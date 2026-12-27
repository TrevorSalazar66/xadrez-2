import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CORE_MAX,
  CORE_MIN,
  FACES,
  GRID_SIZE,
  coordKey,
  coordToWorld3D,
  formatCoordNotation,
  inBounds,
  parseCoordKey,
  sameCoord,
} from '../engine/cubeTopology';
import {
  getInspectionMovesForSquare,
  getLegalMovesForSquare,
} from '../engine/chessEngine';
import type {
  Coord,
  FaceIndex,
  GameState,
  LegalMove,
  Piece,
  PieceType,
} from '../engine/types';

export interface PendingMove {
  from: Coord;
  to: Coord;
  promotion?: PieceType;
}

interface CubeChess3DProps {
  state: GameState;
  displayBoard: Record<string, Piece>;
  mySeat: number | null;
  isReplayMode: boolean;
  pendingMove: PendingMove | null;
  focusFaceTrigger: { face: FaceIndex; nonce: number } | null;
  onSelectMove: (move: PendingMove) => void;
}

const CELL_SPACING = 1.15;
const CORE_SPAN = 8 * CELL_SPACING; // Miolo central 8x8x8
const ARM_DEPTH = 3 * CELL_SPACING; // Braços de profundidade 3 (como na imagem 14x14 sem cantos!)

const PIECE_SYMBOLS: Record<PieceType, string> = {
  K: '♔',
  Q: '♕',
  R: '♖',
  B: '♗',
  N: '♘',
  P: '♙',
};

const PIECE_HEIGHTS: Record<PieceType, number> = {
  P: 0.62,
  R: 0.78,
  N: 0.9,
  B: 1.02,
  Q: 1.18,
  K: 1.32,
};

// Cache de texturas para badges flutuantes (zero recriação a cada render!)
const badgeTextureCache = new Map<string, THREE.CanvasTexture>();

function getPieceBadgeTexture(type: PieceType, colorHex: string): THREE.CanvasTexture {
  const key = `${type}:${colorHex}`;
  const cached = badgeTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Círculo escuro de contraste com borda na cor do jogador
  ctx.beginPath();
  ctx.arc(64, 64, 52, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(9, 13, 22, 0.88)';
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = colorHex;
  ctx.stroke();

  // Símbolo nítido da peça
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 68px serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(PIECE_SYMBOLS[type], 64, 68);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  badgeTextureCache.set(key, tex);
  return tex;
}

function buildSpatialPieceMesh(
  type: PieceType,
  colorHex: string,
  accentHex: string,
  faded: boolean
): THREE.Group {
  const group = new THREE.Group();
  const mainMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    roughness: 0.25,
    metalness: 0.35,
    emissive: new THREE.Color(colorHex),
    emissiveIntensity: faded ? 0.02 : 0.1,
    transparent: faded,
    opacity: faded ? 0.18 : 1,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(accentHex),
    roughness: 0.18,
    metalness: 0.65,
    emissive: new THREE.Color(accentHex),
    emissiveIntensity: faded ? 0.02 : 0.18,
    transparent: faded,
    opacity: faded ? 0.18 : 1,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    roughness: 0.2,
    metalness: 0.8,
    transparent: faded,
    opacity: faded ? 0.18 : 1,
  });

  // Base da célula demarcada embaixo da peça
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(0.82, 0.06, 0.82),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: faded ? 0.06 : 0.28,
    })
  );
  pad.position.y = -0.47;
  group.add(pad);

  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.1, 20), mainMat);
  pedestal.position.y = -0.39;
  const ringBase = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.03, 10, 20), trimMat);
  ringBase.rotation.x = Math.PI / 2;
  ringBase.position.y = -0.34;
  group.add(pedestal, ringBase);

  if (type === 'P') {
    // Peão: compacto, arredondado, menor altura
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.24, 0.3, 18), mainMat);
    body.position.y = -0.18;
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.05, 16), trimMat);
    collar.position.y = -0.02;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 18, 18), mainMat);
    head.position.y = 0.11;
    group.add(body, collar, head);
  } else if (type === 'R') {
    // Torre: larga, cilíndrica robusta com 4 ameias bem pronunciadas
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.29, 0.44, 18), mainMat);
    tower.position.y = -0.12;
    const topBand = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.25, 0.12, 18), trimMat);
    topBand.position.y = 0.14;
    group.add(tower, topBand);
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const merlon = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.15, 0.13), mainMat);
      merlon.position.set(Math.cos(ang) * 0.19, 0.26, Math.sin(ang) * 0.19);
      group.add(merlon);
    }
  } else if (type === 'N') {
    // Cavalo: silhueta angular distinta com pescoço curvo, focinho, crina e 2 orelhas
    const lower = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.27, 0.24, 16), mainMat);
    lower.position.y = -0.22;
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.42, 0.26), mainMat);
    neck.position.set(0, 0.02, -0.02);
    neck.rotation.x = -0.28;
    const mane = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.36, 0.14), trimMat);
    mane.position.set(0, 0.04, -0.16);
    mane.rotation.x = -0.28;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.36), mainMat);
    head.position.set(0, 0.22, 0.12);
    head.rotation.x = 0.25;
    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.14), trimMat);
    muzzle.position.set(0, 0.18, 0.3);
    const earL = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.18, 8), trimMat);
    earL.position.set(-0.08, 0.36, -0.02);
    const earR = earL.clone();
    earR.position.x = 0.08;
    group.add(lower, neck, mane, head, muzzle, earL, earR);
  } else if (type === 'B') {
    // Bispo: alto e esguio com mitra pontiaguda, anel diagonal contrastante e esfera no topo
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.26, 0.46, 18), mainMat);
    stem.position.y = -0.11;
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.035, 10, 18), trimMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.13;
    const mitre = new THREE.Mesh(new THREE.ConeGeometry(0.21, 0.42, 18), mainMat);
    mitre.position.y = 0.34;
    const slash = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.28), trimMat);
    slash.position.y = 0.3;
    slash.rotation.z = 0.55;
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 14, 14), goldMat);
    orb.position.y = 0.58;
    group.add(stem, collar, mitre, slash, orb);
  } else if (type === 'Q') {
    // Rainha: alta, coroa aberta com 6 pontas douradas e joia central
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.28, 0.58, 20), mainMat);
    body.position.y = -0.05;
    const crownBase = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.16, 0.16, 18), trimMat);
    crownBase.position.y = 0.3;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 16), mainMat);
    dome.position.y = 0.4;
    const jewel = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), goldMat);
    jewel.position.y = 0.6;
    group.add(body, crownBase, dome, jewel);
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI * 2) / 6;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), goldMat);
      tip.position.set(Math.cos(ang) * 0.23, 0.43, Math.sin(ang) * 0.23);
      group.add(tip);
    }
  } else if (type === 'K') {
    // Rei: o mais alto, coroa imperial larga + cruz dourada bem destacada no topo
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.3, 0.66, 20), mainMat);
    body.position.y = -0.01;
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.04, 10, 20), goldMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.33;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.19, 0.2, 18), trimMat);
    crown.position.y = 0.44;
    const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.34, 0.09), goldMat);
    crossV.position.y = 0.68;
    const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.09), goldMat);
    crossH.position.y = 0.72;
    group.add(body, collar, crown, crossV, crossH);
  }

  // Badge flutuante com símbolo clássico da peça (diferenciação instantânea de qualquer ângulo!)
  const spriteMat = new THREE.SpriteMaterial({
    map: getPieceBadgeTexture(type, colorHex),
    transparent: true,
    opacity: faded ? 0.15 : 0.95,
    depthTest: true,
  });
  const badge = new THREE.Sprite(spriteMat);
  badge.scale.set(0.46, 0.46, 1);
  badge.position.y = PIECE_HEIGHTS[type] - 0.18;
  group.add(badge);

  return group;
}

/**
 * Constrói a estrutura visual do Cubo em Cruz 3D (14x14x14 sem os cantos 3x3):
 * - Miolo central 8x8x8
 * - 6 braços/câmaras 8x8x3 saindo de cada face na cor da zona correspondente
 * - Pontos sutis marcando apenas as células válidas (inBounds)
 */
function buildInternalSpatialGrid(): THREE.Group {
  const gridGroup = new THREE.Group();
  const coreHalf = CORE_SPAN / 2;

  // 1. Miolo central 8x8x8
  const coreEdges = new THREE.EdgesGeometry(
    new THREE.BoxGeometry(CORE_SPAN, CORE_SPAN, CORE_SPAN)
  );
  gridGroup.add(
    new THREE.LineSegments(
      coreEdges,
      new THREE.LineBasicMaterial({ color: 0x818cf8, transparent: true, opacity: 0.75 })
    )
  );

  // 2. Os 6 braços 8x8x3 (1 em cada face do miolo central, replicando a cruz da imagem em 3D!)
  const armOffset = coreHalf + ARM_DEPTH / 2;
  for (const face of FACES) {
    let sx = CORE_SPAN;
    let sy = CORE_SPAN;
    let sz = CORE_SPAN;
    let px = 0;
    let py = 0;
    let pz = 0;

    if (face.wallAxis === 'z') {
      sz = ARM_DEPTH;
      pz = face.wallCoord === 13 ? armOffset : -armOffset;
    } else if (face.wallAxis === 'x') {
      sx = ARM_DEPTH;
      px = face.wallCoord === 13 ? armOffset : -armOffset;
    } else {
      sy = ARM_DEPTH;
      py = face.wallCoord === 13 ? armOffset : -armOffset;
    }

    const armBox = new THREE.BoxGeometry(sx, sy, sz);
    const armEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(armBox),
      new THREE.LineBasicMaterial({
        color: new THREE.Color(face.colorHex),
        transparent: true,
        opacity: 0.6,
      })
    );
    armEdges.position.set(px, py, pz);
    gridGroup.add(armEdges);

    // Preenchimento translúcido bem sutil na parede de fundo do braço
    const backPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(CORE_SPAN, CORE_SPAN),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(face.colorHex),
        transparent: true,
        opacity: 0.06,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const wallDist = coreHalf + ARM_DEPTH;
    if (face.wallAxis === 'z') {
      backPlane.position.z = face.wallCoord === 13 ? wallDist : -wallDist;
    } else if (face.wallAxis === 'x') {
      backPlane.position.x = face.wallCoord === 13 ? wallDist : -wallDist;
      backPlane.rotation.y = Math.PI / 2;
    } else {
      backPlane.position.y = face.wallCoord === 13 ? wallDist : -wallDist;
      backPlane.rotation.x = Math.PI / 2;
    }
    gridGroup.add(backPlane);
  }

  // 3. Nós/pontos sutis no centro de todas as células válidas do Cubo em Cruz 3D
  const nodePositions: number[] = [];
  for (let x = 0; x < GRID_SIZE; x++) {
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let z = 0; z < GRID_SIZE; z++) {
        if (!inBounds({ x, y, z })) continue;
        const w = coordToWorld3D({ x, y, z }, CELL_SPACING);
        nodePositions.push(w.x, w.y - 0.45, w.z);
      }
    }
  }
  const nodesGeo = new THREE.BufferGeometry();
  nodesGeo.setAttribute('position', new THREE.Float32BufferAttribute(nodePositions, 3));
  gridGroup.add(
    new THREE.Points(
      nodesGeo,
      new THREE.PointsMaterial({
        color: 0x94a3b8,
        size: 0.08,
        transparent: true,
        opacity: 0.34,
      })
    )
  );

  return gridGroup;
}

/**
 * Constrói o tabuleiro xadrez translúcido para a camada Y atual:
 * - Nas camadas centrais (Y ∈ 3..10): formato de CRUZ 14x14 sem os cantos 3x3 (idêntico à imagem!)
 * - Nas camadas dos braços Topo/Base (Y < 3 ou Y > 10): quadrado 8x8 central.
 */
function buildCheckerLayerMesh(yLayer: number): THREE.Group {
  const group = new THREE.Group();
  const tileGeo = new THREE.PlaneGeometry(CELL_SPACING * 0.96, CELL_SPACING * 0.96);
  const lightMat = new THREE.MeshBasicMaterial({
    color: 0xcbd5e1,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const darkMat = new THREE.MeshBasicMaterial({
    color: 0x1e293b,
    transparent: true,
    opacity: 0.32,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const isCoreY = yLayer >= CORE_MIN && yLayer <= CORE_MAX;
  for (let x = 0; x < GRID_SIZE; x++) {
    for (let z = 0; z < GRID_SIZE; z++) {
      const inCoreX = x >= CORE_MIN && x <= CORE_MAX;
      const inCoreZ = z >= CORE_MIN && z <= CORE_MAX;
      const valid = isCoreY ? inCoreX || inCoreZ : inCoreX && inCoreZ;
      if (!valid) continue;

      const tile = new THREE.Mesh(tileGeo, (x + z) % 2 === 0 ? darkMat : lightMat);
      tile.rotation.x = -Math.PI / 2;
      tile.position.set((x - 6.5) * CELL_SPACING, 0, (z - 6.5) * CELL_SPACING);
      group.add(tile);
    }
  }
  return group;
}

export const CubeChess3D: React.FC<CubeChess3DProps> = ({
  state,
  displayBoard,
  mySeat,
  isReplayMode,
  pendingMove,
  focusFaceTrigger,
  onSelectMove,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<Coord | null>(null);
  const [legalMoves, setLegalMoves] = useState<LegalMove[]>([]);
  const [inspectMode, setInspectMode] = useState(false);
  const [inspectLabel, setInspectLabel] = useState<string | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: Coord; to: Coord } | null>(null);
  const [layerFilter, setLayerFilter] = useState<number | null>(null);
  const [layerMenuOpen, setLayerMenuOpen] = useState(false);

  const stateRef = useRef(state);
  const displayBoardRef = useRef(displayBoard);
  const mySeatRef = useRef(mySeat);
  const isReplayRef = useRef(isReplayMode);
  const pendingMoveRef = useRef(pendingMove);
  const selectedRef = useRef(selected);
  const legalMovesRef = useRef(legalMoves);
  const inspectModeRef = useRef(inspectMode);
  const onSelectMoveRef = useRef(onSelectMove);

  stateRef.current = state;
  displayBoardRef.current = displayBoard;
  mySeatRef.current = mySeat;
  isReplayRef.current = isReplayMode;
  pendingMoveRef.current = pendingMove;
  selectedRef.current = selected;
  legalMovesRef.current = legalMoves;
  inspectModeRef.current = inspectMode;
  onSelectMoveRef.current = onSelectMove;

  const sceneRefs = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    piecesGroup: THREE.Group;
    targetsGroup: THREE.Group;
    highlightsGroup: THREE.Group;
    checkerLayer: THREE.Group;
    targetCamPos: THREE.Vector3 | null;
  } | null>(null);

  useEffect(() => {
    setSelected(null);
    setLegalMoves([]);
    setInspectMode(false);
    setInspectLabel(null);
    setPendingPromo(null);
  }, [state.turnNumber, state.turnSeat, state.status, isReplayMode, pendingMove]);

  useEffect(() => {
    if (!focusFaceTrigger || !sceneRefs.current) return;
    const face = FACES[focusFaceTrigger.face];
    const dist = 25;
    sceneRefs.current.targetCamPos = new THREE.Vector3(
      face.camDir.x * dist,
      face.camDir.y * dist,
      face.camDir.z * dist
    );
  }, [focusFaceTrigger]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = null;

    const camera = new THREE.PerspectiveCamera(
      46,
      container.clientWidth / container.clientHeight,
      0.1,
      120
    );

    const initialFaceIdx =
      mySeatRef.current !== null
        ? stateRef.current.players[mySeatRef.current]?.face ?? 2
        : 2;
    const initFace = FACES[initialFaceIdx];
    camera.position.set(
      initFace.camDir.x * 23 + 6,
      initFace.camDir.y * 23 + 8,
      initFace.camDir.z * 23 + 3
    );

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = false;
    controls.minDistance = 10;
    controls.maxDistance = 52;
    controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_ROTATE,
    };

    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const dir1 = new THREE.DirectionalLight(0xffffff, 0.95);
    dir1.position.set(16, 22, 14);
    scene.add(dir1);
    const dir2 = new THREE.DirectionalLight(0xa5b4fc, 0.55);
    dir2.position.set(-16, -14, -18);
    scene.add(dir2);

    // Malha espacial do Cubo em Cruz 3D (14x14x14 sem cantos)
    scene.add(buildInternalSpatialGrid());

    // Tabuleiro xadrez translúcido em cruz na camada central Y=6
    const checkerLayer = new THREE.Group();
    checkerLayer.add(buildCheckerLayerMesh(6));
    checkerLayer.position.y = (6 - 6.5) * CELL_SPACING - 0.48;
    scene.add(checkerLayer);

    const piecesGroup = new THREE.Group();
    const targetsGroup = new THREE.Group();
    const highlightsGroup = new THREE.Group();
    scene.add(piecesGroup);
    scene.add(targetsGroup);
    scene.add(highlightsGroup);

    sceneRefs.current = {
      scene,
      camera,
      controls,
      piecesGroup,
      targetsGroup,
      highlightsGroup,
      checkerLayer,
      targetCamPos: null,
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
      if (sceneRefs.current) sceneRefs.current.targetCamPos = null;
    };

    const handlePointerUp = (e: PointerEvent) => {
      // Tolerância maior para toque com dedo em telas Android (12px)
      const maxMove = e.pointerType === 'touch' ? 12 : 6;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > maxMove) return;

      const curState = stateRef.current;
      const curBoard = displayBoardRef.current;
      const curSeat = mySeatRef.current;
      const canPlayNow =
        curState.status === 'playing' &&
        !isReplayRef.current &&
        !pendingMoveRef.current &&
        curSeat !== null &&
        curState.turnSeat === curSeat;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      // 1. Se pode jogar e não está apenas inspecionando, checa clique nos destinos legais
      if (canPlayNow && !inspectModeRef.current) {
        const targetHits = raycaster.intersectObjects(targetsGroup.children, true);
        if (targetHits.length > 0 && selectedRef.current) {
          let obj: THREE.Object3D | null = targetHits[0].object;
          while (obj && !obj.userData?.coord) obj = obj.parent;
          const destCoord = obj?.userData?.coord as Coord | undefined;
          if (destCoord) {
            const matching = legalMovesRef.current.filter((m) => sameCoord(m.to, destCoord));
            if (matching.length > 0) {
              if (matching.some((m) => Boolean(m.promotion))) {
                setPendingPromo({ from: selectedRef.current, to: destCoord });
              } else {
                onSelectMoveRef.current({ from: selectedRef.current, to: destCoord });
              }
              return;
            }
          }
        }
      }

      // 2. Checa clique em QUALQUER peça no tabuleiro (própria, aliada ou inimiga!)
      const pieceHits = raycaster.intersectObjects(piecesGroup.children, true);
      if (pieceHits.length > 0) {
        let obj: THREE.Object3D | null = pieceHits[0].object;
        while (obj && !obj.userData?.coord) obj = obj.parent;
        const clickedCoord = obj?.userData?.coord as Coord | undefined;
        if (clickedCoord) {
          // Se está no modo jogar e clicou numa peça inimiga que é destino de captura legal
          if (canPlayNow && !inspectModeRef.current && selectedRef.current) {
            const matching = legalMovesRef.current.filter((m) =>
              sameCoord(m.to, clickedCoord)
            );
            if (matching.length > 0) {
              if (matching.some((m) => Boolean(m.promotion))) {
                setPendingPromo({ from: selectedRef.current, to: clickedCoord });
              } else {
                onSelectMoveRef.current({ from: selectedRef.current, to: clickedCoord });
              }
              return;
            }
          }

          const piece = curBoard[coordKey(clickedCoord)];
          if (piece) {
            const ownerName = curState.players[piece.owner]?.username ?? `J${piece.owner + 1}`;
            const sym = PIECE_SYMBOLS[piece.type];
            if (canPlayNow && piece.owner === curSeat) {
              // Seleciona peça própria para jogar
              setSelected(clickedCoord);
              setInspectMode(false);
              setInspectLabel(`${sym} ${formatCoordNotation(clickedCoord)}`);
              setLegalMoves(getLegalMovesForSquare(curState, clickedCoord));
            } else {
              // Inspeciona o range/alcance de QUALQUER peça (aliada ou inimiga, mesmo fora do turno!)
              setSelected(clickedCoord);
              setInspectMode(true);
              setInspectLabel(`Alcance ${sym} (${ownerName})`);
              setLegalMoves(getInspectionMovesForSquare(curState, clickedCoord, curBoard));
            }
            return;
          }
        }
      }

      setSelected(null);
      setLegalMoves([]);
      setInspectMode(false);
      setInspectLabel(null);
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w === 0 || h === 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      if (sceneRefs.current?.targetCamPos) {
        camera.position.lerp(sceneRefs.current.targetCamPos, 0.1);
        if (camera.position.distanceTo(sceneRefs.current.targetCamPos) < 0.08) {
          sceneRefs.current.targetCamPos = null;
        }
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRefs.current = null;
    };
  }, []);

  // Posiciona e adapta o formato do tabuleiro xadrez translúcido na camada Y ativa (Cruz 14x14 no miolo, 8x8 nos braços Topo/Base)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    const activeY = layerFilter !== null ? layerFilter : selected ? selected.y : 6;
    while (refs.checkerLayer.children.length > 0) {
      refs.checkerLayer.remove(refs.checkerLayer.children[0]);
    }
    refs.checkerLayer.add(buildCheckerLayerMesh(activeY));
    refs.checkerLayer.position.y = (activeY - 6.5) * CELL_SPACING - 0.48;
  }, [layerFilter, selected]);

  // Sincroniza peças 3D usando displayBoard (suporta replay e pré-visualização da jogada pendente!)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    while (refs.piecesGroup.children.length > 0) {
      refs.piecesGroup.remove(refs.piecesGroup.children[0]);
    }

    for (const [key, piece] of Object.entries(displayBoard)) {
      const coord = parseCoordKey(key);
      const owner = state.players[piece.owner];
      if (!owner) continue;

      const faded = layerFilter !== null && coord.y !== layerFilter;
      const mesh = buildSpatialPieceMesh(piece.type, owner.colorHex, owner.accentHex, faded);
      const pos = coordToWorld3D(coord, CELL_SPACING);
      mesh.position.set(pos.x, pos.y, pos.z);
      mesh.userData = { coord };
      refs.piecesGroup.add(mesh);
    }
  }, [displayBoard, state.players, layerFilter]);

  // Sincroniza destaques espaciais (seleção, destinos legais/inspeção, jogada pendente, último lance, xeque)
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    while (refs.targetsGroup.children.length > 0) {
      refs.targetsGroup.remove(refs.targetsGroup.children[0]);
    }
    while (refs.highlightsGroup.children.length > 0) {
      refs.highlightsGroup.remove(refs.highlightsGroup.children[0]);
    }

    const addVoxelWireframe = (coord: Coord, color: number, opacity = 0.7) => {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(CELL_SPACING * 0.92, CELL_SPACING * 0.92, CELL_SPACING * 0.92),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: opacity * 0.22,
          depthWrite: false,
        })
      );
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(
          new THREE.BoxGeometry(CELL_SPACING * 0.94, CELL_SPACING * 0.94, CELL_SPACING * 0.94)
        ),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity })
      );
      const pos = coordToWorld3D(coord, CELL_SPACING);
      box.position.set(pos.x, pos.y, pos.z);
      edges.position.set(pos.x, pos.y, pos.z);
      refs.highlightsGroup.add(box, edges);
    };

    if (pendingMove) {
      addVoxelWireframe(pendingMove.from, 0xf59e0b, 0.8);
      addVoxelWireframe(pendingMove.to, 0x22c55e, 0.95);
    } else if (state.lastMove && !isReplayMode) {
      addVoxelWireframe(state.lastMove.from, 0x6366f1, 0.55);
      addVoxelWireframe(state.lastMove.to, 0x818cf8, 0.9);
    }

    if (!isReplayMode) {
      for (const checkSeat of state.inCheckSeats) {
        for (const [key, p] of Object.entries(displayBoard)) {
          if (p.owner === checkSeat && p.type === 'K') {
            addVoxelWireframe(parseCoordKey(key), 0xef4444, 0.95);
          }
        }
      }
    }

    if (selected) {
      addVoxelWireframe(selected, inspectMode ? 0x38bdf8 : 0xfacc15, 0.95);
    }

    const seen = new Set<string>();
    const guidePositions: number[] = [];
    const fromWorld = selected ? coordToWorld3D(selected, CELL_SPACING) : null;

    for (const mv of legalMoves) {
      const k = coordKey(mv.to);
      if (seen.has(k)) continue;
      seen.add(k);

      const pos = coordToWorld3D(mv.to, CELL_SPACING);
      const color = inspectMode
        ? mv.captures
          ? 0xd946ef // Roxo/Magenta: captura no modo inspeção
          : 0x38bdf8 // Ciano: alcance no modo inspeção
        : mv.captures
        ? 0xf43f5e // Vermelho: captura jogável
        : 0x22c55e; // Verde: movimento jogável

      const cellEdges = new THREE.LineSegments(
        new THREE.EdgesGeometry(
          new THREE.BoxGeometry(CELL_SPACING * 0.86, CELL_SPACING * 0.86, CELL_SPACING * 0.86)
        ),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.72 })
      );
      cellEdges.position.set(pos.x, pos.y, pos.z);
      refs.highlightsGroup.add(cellEdges);

      const marker = new THREE.Mesh(
        mv.captures
          ? new THREE.OctahedronGeometry(0.42, 0)
          : new THREE.BoxGeometry(0.46, 0.46, 0.46),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: inspectMode ? 0.52 : mv.captures ? 0.82 : 0.65,
        })
      );
      marker.position.set(pos.x, pos.y, pos.z);
      marker.userData = { coord: mv.to };
      refs.targetsGroup.add(marker);

      if (fromWorld) {
        guidePositions.push(fromWorld.x, fromWorld.y, fromWorld.z, pos.x, pos.y, pos.z);
      }
    }

    if (guidePositions.length > 0) {
      const guideGeo = new THREE.BufferGeometry();
      guideGeo.setAttribute('position', new THREE.Float32BufferAttribute(guidePositions, 3));
      refs.highlightsGroup.add(
        new THREE.LineSegments(
          guideGeo,
          new THREE.LineBasicMaterial({
            color: inspectMode ? 0xc084fc : 0x38bdf8,
            transparent: true,
            opacity: 0.28,
          })
        )
      );
    }
  }, [
    selected,
    legalMoves,
    inspectMode,
    pendingMove,
    isReplayMode,
    state.lastMove,
    state.inCheckSeats,
    displayBoard,
  ]);

  return (
    <div className="relative w-full h-full min-h-0">
      <div
        ref={mountRef}
        className="w-full h-full touch-none cursor-grab active:cursor-grabbing"
      />

      {/* Filtro de Camada Y: recolhível no mobile Android, sempre aberto no desktop */}
      <div className="absolute left-2 sm:left-3 top-14 z-20 flex flex-col gap-1">
        <button
          onClick={() => setLayerMenuOpen((o) => !o)}
          className="sm:hidden px-2.5 py-1.5 rounded-xl glass-panel text-[11px] font-bold text-indigo-200 flex items-center gap-1 shadow"
        >
          Y: {layerFilter === null ? 'Todas' : layerFilter + 1}
        </button>

        <div
          className={`${
            layerMenuOpen ? 'flex' : 'hidden sm:flex'
          } flex-col gap-1 p-1.5 sm:p-2 rounded-2xl glass-panel`}
        >
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 text-center px-1">
            Camada Y
          </span>
          <button
            onClick={() => {
              setLayerFilter(null);
              setLayerMenuOpen(false);
            }}
            className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
              layerFilter === null
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
            }`}
          >
            Todas
          </button>
          <div className="max-h-56 overflow-y-auto flex flex-col gap-1 no-scrollbar">
            {[13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((y) => (
              <button
                key={y}
                onClick={() => {
                  setLayerFilter(layerFilter === y ? null : y);
                  setLayerMenuOpen(false);
                }}
                className={`px-2 py-0.5 rounded-md text-[11px] font-mono transition ${
                  layerFilter === y
                    ? 'bg-indigo-500 text-white font-bold'
                    : 'bg-slate-900/70 text-slate-400 hover:text-white'
                }`}
              >
                Y={y + 1}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Info da peça selecionada ou inspecionada */}
      {selected && (
        <div
          className={`absolute right-2 sm:right-3 top-14 z-20 px-2.5 py-1.5 rounded-xl glass-panel text-[11px] sm:text-xs font-mono ${
            inspectMode ? 'text-cyan-300 border-cyan-500/40' : 'text-amber-200'
          }`}
        >
          {inspectLabel ?? formatCoordNotation(selected)} • {legalMoves.length} casas
        </div>
      )}

      {/* Modal de Promoção de Peão */}
      {pendingPromo && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="glass-panel rounded-2xl p-6 max-w-sm w-full mx-4 shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-2">Promoção de Peão</h3>
            <p className="text-sm text-slate-300 mb-4">
              Escolha em qual peça deseja promover o seu peão:
            </p>
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  { type: 'Q', label: 'Rainha ♛' },
                  { type: 'R', label: 'Torre ♜' },
                  { type: 'B', label: 'Bispo ♝' },
                  { type: 'N', label: 'Cavalo ♞' },
                ] as const
              ).map((item) => (
                <button
                  key={item.type}
                  onClick={() => {
                    const p = pendingPromo;
                    setPendingPromo(null);
                    onSelectMove({ from: p.from, to: p.to, promotion: item.type });
                  }}
                  className="py-3 px-4 rounded-xl bg-indigo-600/80 hover:bg-indigo-500 text-white font-semibold transition"
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => setPendingPromo(null)}
              className="mt-4 w-full py-2 text-xs text-slate-400 hover:text-white transition"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
