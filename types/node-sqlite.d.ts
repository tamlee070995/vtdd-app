declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string, options?: { readOnly?: boolean });
    exec(sql: string): void;
    close(): void;
    prepare(sql: string): {
      get(...parameters: (string | number | null)[]): Record<string, unknown> | undefined;
      all(...parameters: (string | number | null)[]): Record<string, unknown>[];
      run(...parameters: (string | number | Uint8Array | null)[]): { changes: number; lastInsertRowid: number | bigint };
    };
  }
}
