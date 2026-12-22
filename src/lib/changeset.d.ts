import type { AppData, Product, Transaction } from '../types';

export type SettingKey = 'receiptSettings' | 'customerDisplaySettings' | 'soundSettings' | 'posSettings';
export const SETTING_KEYS: SettingKey[];

export interface ChangeSet {
  productsUpsert?: Product[];
  productIdsDelete?: string[];
  transactionsUpsert?: Transaction[];
  settings?: Partial<Pick<AppData, SettingKey>>;
}

export type SyncData = Pick<AppData, 'products' | 'transactions' | SettingKey>;

export interface Snapshot {
  productsRef: Product[];
  transactionsRef: Transaction[];
  products: Map<string, Product>;
  transactions: Map<string, Transaction>;
  settings: Partial<Pick<AppData, SettingKey>>;
}

export function createSnapshot(data: SyncData): Snapshot;
export function computeChanges(snapshot: Snapshot, data: SyncData): ChangeSet | null;
export function commitChanges(snapshot: Snapshot, data: SyncData, changes: ChangeSet): void;

export interface Syncer {
  init(data: SyncData): void;
  isReady(): boolean;
  sync(): Promise<void>;
  flush(): Promise<void>;
  hasPending(): boolean;
}

export function createSyncer(opts: {
  getData: () => SyncData;
  apply: (changes: ChangeSet) => Promise<{ success: boolean; error?: string }>;
  onError?: (message: string) => void;
  onSaved?: (changes: ChangeSet) => void;
  retryMs?: number;
}): Syncer;
