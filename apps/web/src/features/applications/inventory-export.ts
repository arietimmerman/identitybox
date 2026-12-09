export type InventoryExportKind = 'accounts' | 'entitlements' | 'memberships';
type ExportPage = {
  filename: string;
  header: string;
  csv: string;
  count: number;
  nextCursor: string | null;
};

export async function collectInventoryExport(
  request: <T>(path: string) => Promise<T>,
  applicationId: string,
  kind: InventoryExportKind,
  progress: (count: number) => void,
) {
  const parts: BlobPart[] = ['\ufeff'];
  let cursor: string | null = null;
  let filename = '';
  let count = 0;
  do {
    const page: ExportPage = await request<ExportPage>(
      `applications/${applicationId}/export?kind=${kind}${cursor ? '&after=' + encodeURIComponent(cursor) : ''}`,
    );
    if (!filename) {
      filename = page.filename;
      parts.push(page.header);
    }
    parts.push(page.csv);
    count += page.count;
    progress(count);
    if (page.nextCursor && (page.nextCursor === cursor || page.count === 0))
      throw new Error('Export did not advance. Please try again.');
    cursor = page.nextCursor;
  } while (cursor);
  return { blob: new Blob(parts, { type: 'text/csv;charset=utf-8' }), filename, count };
}
