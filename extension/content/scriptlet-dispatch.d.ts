export interface MainWorldScriptletEntry {
  name: string;
  args: (string | number)[];
}

export function applyScriptletsMainWorld(rawEntries: MainWorldScriptletEntry[]): void;
