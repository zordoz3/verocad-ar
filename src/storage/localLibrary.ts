import {
  CadPartMetadata,
  CadUnit,
  DEFAULT_VISUAL_CONFIG,
  StoredCadPart,
  VisualConfig,
} from '../types/cad';

const DB_NAME = 'verocad_ar_library_v1';
const DB_VERSION = 1;
const STORE_NAME = 'cad_parts';

const PREFS_KEY = 'verocad_ar_prefs_v1';

export interface UserPreferences {
  activePartId: string | null;
  visual: VisualConfig;
}

export const BUILTIN_PARTS: CadPartMetadata[] = [
  {
    id: 'sample-flange-dn100',
    name: 'Flange Industrial DN100',
    subtitle: '8 furos Ø18 mm · Furo central Ø104 mm',
    format: 'procedural',
    unit: 'mm',
    dimensionsMm: { x: 220, y: 48, z: 220 },
    triangleCount: 4860,
    createdAt: 1,
    proceduralId: 'flange-dn100',
  },
  {
    id: 'sample-bearing-bracket',
    name: 'Suporte de Mancal CNC',
    subtitle: 'Base 4 furos · Alojamento Ø56 mm · Nervuras',
    format: 'procedural',
    unit: 'mm',
    dimensionsMm: { x: 160, y: 112, z: 96 },
    triangleCount: 3920,
    createdAt: 2,
    proceduralId: 'bearing-bracket',
  },
  {
    id: 'sample-hydraulic-manifold',
    name: 'Bloco Manifold Hidráulico',
    subtitle: 'Montagem com tampa, 4 parafusos e pórticos',
    format: 'procedural',
    unit: 'mm',
    dimensionsMm: { x: 140, y: 84, z: 100 },
    triangleCount: 5440,
    createdAt: 3,
    proceduralId: 'hydraulic-manifold',
  },
];

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste navegador.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Erro ao abrir biblioteca local.'));
  });
}

export async function listSavedParts(): Promise<CadPartMetadata[]> {
  try {
    const db = await openDb();
    return await new Promise<CadPartMetadata[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredCadPart[]).map(({ buffer: _b, ...meta }) => meta);
        items.sort((a, b) => b.createdAt - a.createdAt);
        resolve(items);
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return [];
  }
}

export async function getSavedPart(id: string): Promise<StoredCadPart | null> {
  try {
    const db = await openDb();
    return await new Promise<StoredCadPart | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => resolve((req.result as StoredCadPart | undefined) ?? null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function saveImportedPart(part: StoredCadPart): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(part);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Falha ao salvar peça localmente.'));
    };
  });
}

export async function updatePartUnitInDb(
  id: string,
  unit: CadUnit,
  dimensionsMm: { x: number; y: number; z: number }
): Promise<void> {
  const existing = await getSavedPart(id);
  if (!existing) return;
  await saveImportedPart({
    ...existing,
    unit,
    dimensionsMm,
  });
}

export async function deleteSavedPart(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Falha ao excluir peça.'));
    };
  });
}

export function loadUserPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return {
        activePartId: null,
        visual: { ...DEFAULT_VISUAL_CONFIG },
      };
    }
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    const savedId = parsed.activePartId ?? null;
    const isBuiltin = savedId ? BUILTIN_PARTS.some((p) => p.id === savedId) : false;
    return {
      activePartId: isBuiltin ? null : savedId,
      visual: {
        ...DEFAULT_VISUAL_CONFIG,
        ...(parsed.visual || {}),
      },
    };
  } catch {
    return {
      activePartId: null,
      visual: { ...DEFAULT_VISUAL_CONFIG },
    };
  }
}

export function saveUserPreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}
