import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ModuleRef } from '@nestjs/core';
import { DomainInvoker } from '../src/interfaces/api/domain-invoker.service';
import { createOpenApiDocument } from '../src/interfaces/api/openapi';

// Registry discovery never resolves providers or connects to the database.
const document = createOpenApiDocument(new DomainInvoker({} as ModuleRef));
const destination = resolve(process.argv[2] ?? '../../docs/openapi.json');
writeFileSync(destination, JSON.stringify(document, null, 2) + '\n');
console.log(`Exported ${Object.keys(document.paths).length} paths to ${destination}`);
