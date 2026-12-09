import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  AttributeMapping,
  boundedJson,
  evaluateSync,
  Evaluation,
  MAX_BYTES,
  PreparedRule,
  prepareRules,
  RUNTIME_VERSION,
  validatePrepared,
  validateRules,
} from './core';
import { refreshTransform } from './refresh-transform';

export type PreparedRecord = { id: string; rules: PreparedRule[] };

@Injectable()
export class TransformService {
  private readonly logger = new Logger('Transforms');
  async evaluateBatch(
    tenantId: string,
    actor: string,
    records: { id: string; attributes: Record<string, unknown> }[],
    rules: AttributeMapping[],
  ): Promise<Record<string, Record<string, unknown>>> {
    validateRules(rules);
    const mapped: Record<string, Record<string, unknown>> = Object.create(null);
    for (let start = 0; start < records.length; start += 100) {
      Object.assign(
        mapped,
        await this.evaluatePreparedBatch(
          tenantId,
          actor,
          records
            .slice(start, start + 100)
            .map((record) => ({ id: record.id, rules: prepareRules(record.attributes, rules) })),
        ),
      );
    }
    return mapped;
  }

  async evaluatePreparedBatch(
    tenantId: string,
    actor: string,
    records: PreparedRecord[],
  ): Promise<Record<string, Record<string, unknown>>> {
    if (
      records.length > 100 ||
      records.some(
        (record) =>
          !record.id ||
          record.id.length > 200 ||
          ['__proto__', 'prototype', 'constructor'].includes(record.id),
      ) ||
      new Set(records.map((record) => record.id)).size !== records.length
    )
      throw new BadRequestException('Invalid transform batch records');
    for (const record of records) validatePrepared(record.rules);
    const mapped: Record<string, Record<string, unknown>> = Object.create(null);
    if (
      !records.some((record) =>
        record.rules.some((rule) => rule.transforms.some((step) => step.op === 'javascript')),
      )
    ) {
      for (const record of records)
        mapped[record.id] = (await this.evaluatePrepared(tenantId, actor, record.rules)).mapped;
      return mapped;
    }
    // Bound both input bytes and response bytes; large outputs retry in smaller groups.
    for (let start = 0; start < records.length; ) {
      let end = records.length;
      while (true) {
        const chunk = records.slice(start, end);
        let payload: string;
        try {
          payload = boundedJson({ tenantId, requestId: randomUUID(), batch: true, records: chunk });
        } catch (error) {
          if (end === start + 1)
            throw new BadRequestException(
              error instanceof Error ? error.message : 'Transform input exceeds 256 KiB',
            );
          end = start + Math.max(1, Math.floor((end - start) / 2));
          continue;
        }
        try {
          const result = await refreshTransform(() =>
            this.executePreparedBatch(tenantId, actor, chunk, payload),
          );
          Object.assign(mapped, result);
          start = end;
          break;
        } catch (error) {
          if (!(error instanceof HttpException) || error.getStatus() !== 413 || end === start + 1)
            throw error;
          end = start + Math.max(1, Math.floor((end - start) / 2));
        }
      }
    }
    return mapped;
  }

  private async executePreparedBatch(
    tenantId: string,
    actor: string,
    records: PreparedRecord[],
    payload: string,
  ): Promise<Record<string, Record<string, unknown>>> {
    const address = process.env.TRANSFORM_RUNNER_URL,
      token = process.env.TRANSFORM_RUNNER_TOKEN;
    if (!address || !token || token.length < 32)
      throw new ServiceUnavailableException(
        'Custom JavaScript is unavailable until the isolated transform runner is configured.',
      );
    const url = new URL(address);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
      throw new ServiceUnavailableException('Invalid transform runner configuration');
    const started = Date.now();
    let outcome = 'SUCCESS';
    try {
      const response = await fetch(new URL('/execute', url), {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: payload,
        signal: AbortSignal.timeout(45000),
        redirect: 'error',
      });
      const reader = response.body?.getReader();
      if (!reader) throw new ServiceUnavailableException('Empty transform runner response');
      let bytes = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.length;
        if (bytes > MAX_BYTES + 2048) {
          await reader.cancel();
          throw new HttpException('Transform output exceeds 256 KiB', 413);
        }
        chunks.push(chunk.value);
      }
      const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!response.ok) {
        if (response.status === 429)
          throw new HttpException('Transform runner is busy. Try again shortly.', 429);
        if (response.status === 413 || result.error === 'OUTPUT_LIMIT')
          throw new HttpException('Transform batch exceeds 256 KiB', 413);
        if (result.error === 'TIMEOUT')
          throw new BadRequestException('Custom transform batch exceeded its execution limit.');
        if (response.status === 422)
          throw new BadRequestException(
            'Custom transform failed. Check the script, input type and returned JSON value.',
          );
        throw new ServiceUnavailableException(
          'Transform runner is unavailable. No identity values were changed.',
        );
      }
      boundedJson(result.mapped);
      if (
        result.runtime !== RUNTIME_VERSION ||
        !result.mapped ||
        typeof result.mapped !== 'object' ||
        Array.isArray(result.mapped) ||
        Object.keys(result.mapped).length !== records.length
      )
        throw new BadRequestException('Invalid transform runner batch result');
      for (const record of records) {
        const value = result.mapped[record.id],
          targets = new Set(record.rules.map((rule) => rule.target));
        if (
          !Object.hasOwn(result.mapped, record.id) ||
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value) ||
          Object.keys(value).some((key) => !targets.has(key))
        )
          throw new BadRequestException('Invalid transform runner batch result');
      }
      return result.mapped;
    } catch (error) {
      outcome = error instanceof HttpException ? String(error.getStatus()) : 'FAILED';
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException(
        'Transform batch execution failed. No identity values were changed.',
      );
    } finally {
      const scriptHashes = [
        ...new Set(
          records.flatMap((record) =>
            record.rules.flatMap((rule) =>
              rule.transforms
                .filter((step) => step.op === 'javascript')
                .map((step) => createHash('sha256').update(step.code!).digest('hex')),
            ),
          ),
        ),
      ];
      this.logger.log(
        JSON.stringify({
          event: 'transform.batch',
          tenantId,
          actor,
          recordCount: records.length,
          scriptHashes,
          runtime: RUNTIME_VERSION,
          outcome,
          durationMs: Date.now() - started,
        }),
      );
    }
  }
  async evaluate(
    tenantId: string,
    actor: string,
    attributes: Record<string, unknown>,
    rules: AttributeMapping[],
    automaticInputs?: Record<string, unknown>,
  ): Promise<Evaluation & { durationMs: number; runtime: string }> {
    return this.evaluatePrepared(tenantId, actor, prepareRules(attributes, rules, automaticInputs));
  }
  async evaluatePrepared(
    tenantId: string,
    actor: string,
    prepared: PreparedRule[],
  ): Promise<Evaluation & { durationMs: number; runtime: string }> {
    validatePrepared(prepared);
    const started = Date.now(),
      requestId = randomUUID();
    const scripts = prepared.flatMap((rule) =>
      rule.transforms
        .filter((step) => step.op === 'javascript')
        .map((step) => createHash('sha256').update(step.code!).digest('hex')),
    );
    let outcome = 'SUCCESS';
    try {
      if (!scripts.length)
        return {
          ...evaluateSync(prepared),
          runtime: RUNTIME_VERSION,
          durationMs: Date.now() - started,
        };
      const address = process.env.TRANSFORM_RUNNER_URL,
        token = process.env.TRANSFORM_RUNNER_TOKEN;
      if (!address || !token || token.length < 32)
        throw new ServiceUnavailableException(
          'Custom JavaScript is unavailable until the isolated transform runner is configured.',
        );
      const url = new URL(address);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw new ServiceUnavailableException('Invalid transform runner configuration');
      if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
        throw new ServiceUnavailableException('Remote transform runners require HTTPS');
      const payload = boundedJson({ tenantId, requestId, rules: prepared });
      const response = await fetch(new URL('/execute', url), {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: payload,
        signal: AbortSignal.timeout(20000),
        redirect: 'error',
      });
      const reader = response.body?.getReader();
      if (!reader) throw new ServiceUnavailableException('Empty transform runner response');
      let bytes = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.length;
        if (bytes > MAX_BYTES + 2048) {
          await reader.cancel();
          throw new BadRequestException('Transform output exceeds 256 KiB');
        }
        chunks.push(chunk.value);
      }
      const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!response.ok) {
        if (result.error === 'TIMEOUT')
          throw new BadRequestException(
            'Custom transform exceeded the 2-second execution limit. No identity values were changed.',
          );
        if (response.status === 429)
          throw new HttpException('Transform runner is busy. Try again shortly.', 429);
        if (response.status === 422)
          throw new BadRequestException(
            (typeof result.step === 'string' &&
            /^Mapping [A-Za-z][A-Za-z0-9_]{0,119}, step [0-9]+:$/.test(result.step)
              ? result.step + ' '
              : '') +
              'Custom transform failed. Check the script, input type and returned JSON value.',
          );
        throw new ServiceUnavailableException(
          'Transform runner is unavailable. No identity values were changed.',
        );
      }
      boundedJson({ mapped: result.mapped, steps: result.steps });
      const targets = new Set(prepared.map((rule) => rule.target));
      if (
        !result.mapped ||
        Array.isArray(result.mapped) ||
        typeof result.mapped !== 'object' ||
        Object.keys(result.mapped).some((key) => !targets.has(key)) ||
        !Array.isArray(result.steps) ||
        result.steps.length > 1000 ||
        result.runtime !== RUNTIME_VERSION
      )
        throw new BadRequestException('Invalid transform runner result');
      return {
        mapped: result.mapped,
        steps: result.steps,
        runtime: RUNTIME_VERSION,
        durationMs: Date.now() - started,
      };
    } catch (error) {
      outcome = error instanceof HttpException ? String(error.getStatus()) : 'FAILED';
      if (error instanceof HttpException) throw error;
      if (
        error instanceof Error &&
        ['TimeoutError', 'AbortError', 'TypeError', 'SyntaxError'].includes(error.name)
      )
        throw new ServiceUnavailableException(
          'Transform execution failed. No identity values were changed.',
        );
      throw new BadRequestException(error instanceof Error ? error.message : 'Transform failed');
    } finally {
      this.logger.log(
        JSON.stringify({
          event: 'transform.execution',
          tenantId,
          actor,
          requestId,
          scriptHashes: scripts,
          runtime: RUNTIME_VERSION,
          outcome,
          durationMs: Date.now() - started,
        }),
      );
    }
  }
}
