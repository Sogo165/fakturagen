import { describe, expect, it } from 'vitest';
import type { AppData, Client, Invoice } from '../types';
import { createInvoice } from './invoice';
import { defaultSettings } from './storage';
import { mergeAppData, stableStringify } from './sync';

function invoice(id: string, number: string, updatedAt: string): Invoice {
  return {
    ...createInvoice(defaultSettings),
    id,
    number,
    updatedAt,
  };
}

function client(id: string, name: string, updatedAt: string): Client {
  return {
    id,
    name,
    ico: '',
    dic: '',
    street: '',
    city: '',
    zip: '',
    country: 'Česká republika',
    email: '',
    phone: '',
    web: '',
    createdAt: updatedAt,
    updatedAt,
  };
}

function data(partial: Partial<AppData>): AppData {
  return {
    invoices: [],
    clients: [],
    settings: defaultSettings,
    tombstones: { invoices: {}, clients: {} },
    ...partial,
  };
}

describe('slučování dat mezi zařízeními', () => {
  it('sloučí nezávislé faktury z obou zařízení', () => {
    const local = data({ invoices: [invoice('a', 'FV20260001', '2026-11-01T10:00:00.000Z')] });
    const remote = data({ invoices: [invoice('b', 'FV20260002', '2026-11-01T11:00:00.000Z')] });
    const merged = mergeAppData(local, remote);
    expect(merged.invoices.map((item) => item.id).sort()).toEqual(['a', 'b']);
  });

  it('u stejné faktury zachová novější úpravu', () => {
    const older = invoice('a', 'FV20260001', '2026-11-01T10:00:00.000Z');
    const newer = { ...invoice('a', 'FV20260001', '2026-11-02T10:00:00.000Z'), note: 'novější' };
    const merged = mergeAppData(data({ invoices: [older] }), data({ invoices: [newer] }));
    expect(merged.invoices[0]?.note).toBe('novější');
  });

  it('respektuje smazání a nespojí starý záznam zpět', () => {
    const old = invoice('a', 'FV20260001', '2026-11-01T10:00:00.000Z');
    const deleted = data({ tombstones: { invoices: { a: '2026-11-03T10:00:00.000Z' }, clients: {} } });
    const merged = mergeAppData(data({ invoices: [old] }), deleted);
    expect(merged.invoices).toHaveLength(0);
    expect(merged.tombstones.invoices.a).toBe('2026-11-03T10:00:00.000Z');
  });

  it('sloučí odběratele z různých zařízení', () => {
    const merged = mergeAppData(
      data({ clients: [client('c1', 'Firma A', '2026-11-01T10:00:00.000Z')] }),
      data({ clients: [client('c2', 'Firma B', '2026-11-01T11:00:00.000Z')] }),
    );
    expect(merged.clients.map((item) => item.name).sort()).toEqual(['Firma A', 'Firma B']);
  });

  it('při shodném čase upřednostní vyplněnější nastavení', () => {
    const minimal = data({ settings: { ...defaultSettings } });
    const filled = data({ settings: { ...defaultSettings, name: 'Jan Novák', ico: '12345678' } });
    expect(mergeAppData(minimal, filled).settings.name).toBe('Jan Novák');
  });

  it('vrací stabilní pořadí klíčů pro porovnání', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });
});
