export interface UnplacedRow { row: number; id: string | null; reason: string }
export function compareCodePoints(a: string, b: string): number;
export function gateRows(rows: readonly unknown[], options: { site: string; sites?: string[]; categories: readonly string[] }): { ready: string[]; held: string[]; unplaced: UnplacedRow[] };
export function describeUnplaced(unplaced: readonly UnplacedRow[]): string[];
export function editionHoldReasons(edition: unknown, categories: readonly string[]): string[];
