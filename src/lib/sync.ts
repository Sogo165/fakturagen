import type { AppData, Client, Invoice, Settings } from '../types';
import { normalizeAppData } from './storage';

const EPOCH = '1970-01-01T00:00:00.000Z';

export type SyncStatus = 'local' | 'syncing' | 'synced' | 'offline' | 'error';

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
}

function latestTime(...values: (string | undefined)[]) {
  let latest = EPOCH;
  for (const value of values) {
    if (value && value > latest) latest = value;
  }
  return latest;
}

function mergeCollection<T extends { id: string; updatedAt: string }>(
  localRecords: T[],
  remoteRecords: T[],
  localTombstones: Record<string, string>,
  remoteTombstones: Record<string, string>,
) {
  const localMap = new Map(localRecords.map((record) => [record.id, record]));
  const remoteMap = new Map(remoteRecords.map((record) => [record.id, record]));
  const ids = new Set([...localMap.keys(), ...remoteMap.keys(), ...Object.keys(localTombstones), ...Object.keys(remoteTombstones)]);
  const records: T[] = [];
  const tombstones: Record<string, string> = {};

  for (const id of ids) {
    const local = localMap.get(id);
    const remote = remoteMap.get(id);
    const deletedAt = latestTime(localTombstones[id], remoteTombstones[id]);
    let winner: T | undefined;
    if (local && remote) winner = remote.updatedAt > local.updatedAt ? remote : local;
    else winner = local ?? remote;

    if (winner && (!deletedAt || winner.updatedAt > deletedAt)) records.push(winner);
    else if (deletedAt) tombstones[id] = deletedAt;
  }

  return { records, tombstones };
}

function settingsScore(settings: Settings) {
  return [
    settings.name, settings.ico, settings.dic, settings.street, settings.city,
    settings.zip, settings.email, settings.phone, settings.web, settings.bankAccount,
    settings.iban, settings.defaultNote,
  ].filter((value) => Boolean(value.trim())).length;
}

function mergeSettings(local: Settings, remote: Settings): Settings {
  let winner: Settings;
  if (remote.updatedAt > local.updatedAt) winner = remote;
  else if (local.updatedAt > remote.updatedAt) winner = local;
  else winner = settingsScore(remote) > settingsScore(local) ? remote : local;
  return {
    ...winner,
    nextNumber: Math.max(1, local.nextNumber, remote.nextNumber),
    updatedAt: latestTime(local.updatedAt, remote.updatedAt, winner.updatedAt),
  };
}

export function mergeAppData(localInput: Partial<AppData>, remoteInput: Partial<AppData>): AppData {
  const local = normalizeAppData(localInput);
  const remote = normalizeAppData(remoteInput);
  const invoices = mergeCollection<Invoice>(
    local.invoices,
    remote.invoices,
    local.tombstones.invoices,
    remote.tombstones.invoices,
  );
  const clients = mergeCollection<Client>(
    local.clients,
    remote.clients,
    local.tombstones.clients,
    remote.tombstones.clients,
  );

  return {
    invoices: invoices.records,
    clients: clients.records,
    settings: mergeSettings(local.settings, remote.settings),
    tombstones: {
      invoices: invoices.tombstones,
      clients: clients.tombstones,
    },
  };
}

export function extractNextNumberAfterMerge(data: AppData) {
  return data.settings.nextNumber;
}
