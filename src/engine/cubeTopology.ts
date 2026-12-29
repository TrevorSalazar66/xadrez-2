import type { Coord, FaceIndex, Vec3 } from './types';

export const GRID_SIZE = 14; // 0..13 (miolo 8x8x8 em 3..10 + 6 braços de profundidade 3)
export const CORE_MIN = 3;
export const CORE_MAX = 10;

export interface FaceZone {
  index: FaceIndex;
  name: string;
  shortName: string;
  colorName: string;
  colorHex: string;
  accentHex: string;
  // Vetor unitário apontando do fundo do braço para o INTERIOR do cubo
  inward: Vec3;
  // Vetor da câmera para observar esta zona de fora
  camDir: Vec3;
  // Eixo da linha única de 8 peças (3..10)
  lineAxis: 'x' | 'y' | 'z';
  // Eixo fixo no centro do braço (6)
  centerAxis: 'x' | 'y' | 'z';
  centerCoord: number;
  // Coordenada fixa no fundo do braço (0 ou 13)
  wallAxis: 'x' | 'y' | 'z';
  wallCoord: 0 | 13;
  // Coordenada da parede oposta (onde peões promovem: 13 ou 0)
  promoCoord: 0 | 13;
}

export const FACES: readonly FaceZone[] = [
  {
    index: 0,
    name: 'Topo (Y=14)',
    shortName: 'T',
    colorName: 'Branco',
    colorHex: '#f1f5f9',
    accentHex: '#cbd5e1',
    inward: { x: 0, y: -1, z: 0 },
    camDir: { x: 0, y: 1, z: 0.28 },
    lineAxis: 'x',
    centerAxis: 'z',
    centerCoord: 6,
    wallAxis: 'y',
    wallCoord: 13,
    promoCoord: 0,
  },
  {
    index: 1,
    name: 'Base (Y=1)',
    shortName: 'B',
    colorName: 'Obsidiana',
    colorHex: '#475569',
    accentHex: '#94a3b8',
    inward: { x: 0, y: 1, z: 0 },
    camDir: { x: 0, y: -1, z: 0.28 },
    lineAxis: 'x',
    centerAxis: 'z',
    centerCoord: 6,
    wallAxis: 'y',
    wallCoord: 0,
    promoCoord: 13,
  },
  {
    index: 2,
    name: 'Frente (Z=14)',
    shortName: 'F',
    colorName: 'Carmesim',
    colorHex: '#ef4444',
    accentHex: '#fca5a5',
    inward: { x: 0, y: 0, z: -1 },
    camDir: { x: 0, y: 0.32, z: 1 },
    lineAxis: 'x',
    centerAxis: 'y',
    centerCoord: 6,
    wallAxis: 'z',
    wallCoord: 13,
    promoCoord: 0,
  },
  {
    index: 3,
    name: 'Trás (Z=1)',
    shortName: 'K',
    colorName: 'Safira',
    colorHex: '#3b82f6',
    accentHex: '#93c5fd',
    inward: { x: 0, y: 0, z: 1 },
    camDir: { x: 0, y: 0.32, z: -1 },
    lineAxis: 'x',
    centerAxis: 'y',
    centerCoord: 6,
    wallAxis: 'z',
    wallCoord: 0,
    promoCoord: 13,
  },
  {
    index: 4,
    name: 'Direita (X=14)',
    shortName: 'R',
    colorName: 'Esmeralda',
    colorHex: '#10b981',
    accentHex: '#6ee7b7',
    inward: { x: -1, y: 0, z: 0 },
    camDir: { x: 1, y: 0.32, z: 0 },
    lineAxis: 'z',
    centerAxis: 'y',
    centerCoord: 6,
    wallAxis: 'x',
    wallCoord: 13,
    promoCoord: 0,
  },
  {
    index: 5,
    name: 'Esquerda (X=1)',
    shortName: 'L',
    colorName: 'Âmbar',
    colorHex: '#f59e0b',
    accentHex: '#fcd34d',
    inward: { x: 1, y: 0, z: 0 },
    camDir: { x: -1, y: 0.32, z: 0 },
    lineAxis: 'z',
    centerAxis: 'y',
    centerCoord: 6,
    wallAxis: 'x',
    wallCoord: 0,
    promoCoord: 13,
  },
] as const;

export function getFacesForPlayerCount(count: number): FaceIndex[] {
  switch (count) {
    case 2:
      return [2, 3]; // Frente vs Trás
    case 3:
      return [2, 4, 0];
    case 4:
      return [2, 4, 3, 5]; // Cruz horizontal completa (igual à imagem!)
    case 5:
      return [2, 4, 3, 5, 0];
    case 6:
    default:
      return [2, 3, 4, 5, 0, 1];
  }
}

export const MAX_SHRINK_LEVEL = 5; // 5 => cubo 4x4x4 central (5..8)

/**
 * Tabuleiro Cubo Espacial Completo 3D (14x14x14), respeitando o nível atual da Zona Segura (`shrinkLevel`).
 * - `shrinkLevel = 0`: [0..13]³ (14x14x14)
 * - `shrinkLevel = 1`: [1..12]³ (12x12x12)
 * - ...
 * - `shrinkLevel = 5`: [5..8]³ (4x4x4)
 */
export function inBounds(c: Coord, shrinkLevel = 0): boolean {
  const min = Math.max(0, Math.min(MAX_SHRINK_LEVEL, shrinkLevel));
  const max = GRID_SIZE - 1 - min;
  return (
    c.x >= min &&
    c.x <= max &&
    c.y >= min &&
    c.y <= max &&
    c.z >= min &&
    c.z <= max
  );
}

/**
 * Miolo central 2x2x2 do cubo (coordenadas 6 e 7 em X, Y e Z) usado no modo Rei do Centro.
 */
export function isCenterHill(c: Coord): boolean {
  return (
    (c.x === 6 || c.x === 7) &&
    (c.y === 6 || c.y === 7) &&
    (c.z === 6 || c.z === 7)
  );
}

export function coordKey(c: Coord): string {
  return `${c.x}:${c.y}:${c.z}`;
}

export function parseCoordKey(key: string): Coord {
  const [x, y, z] = key.split(':').map(Number);
  return { x, y, z };
}

export function sameCoord(a: Coord, b: Coord): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

/**
 * Converte coordenada espacial (x, y, z) ∈ [0..13]³ para posição 3D centrada na origem [-6.5..+6.5]³.
 */
export function coordToWorld3D(coord: Coord, spacing = 1.15): Vec3 {
  return {
    x: (coord.x - 6.5) * spacing,
    y: (coord.y - 6.5) * spacing,
    z: (coord.z - 6.5) * spacing,
  };
}

export function formatCoordNotation(coord: Coord): string {
  const files = 'abcdefghijklmn';
  return `${files[coord.x]}${coord.y + 1}z${coord.z + 1}`;
}
