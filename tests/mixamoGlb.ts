/** 自製的最小 GLB：Mixamo 命名、公分單位的 T 字站姿骨架，一秒內把左手臂舉直。 */
const JOINTS: [name: string, parent: string | null, x: number, y: number, z: number][] = [
  ['Hips', null, 0, 100, 0],
  ['Spine', 'Hips', 0, 10, 0], ['Spine1', 'Spine', 0, 12, 0], ['Spine2', 'Spine1', 0, 12, 0],
  ['Neck', 'Spine2', 0, 14, 0], ['Head', 'Neck', 0, 10, 0],
  ...(['Left', 'Right'] as const).flatMap((s): [string, string, number, number, number][] => {
    const k = s === 'Left' ? 1 : -1;
    return [
      [`${s}Shoulder`, 'Spine2', 6 * k, 11, 0], [`${s}Arm`, `${s}Shoulder`, 11 * k, 0, 0],
      [`${s}ForeArm`, `${s}Arm`, 28 * k, 0, 0], [`${s}Hand`, `${s}ForeArm`, 27 * k, 0, 0],
      [`${s}HandMiddle1`, `${s}Hand`, 9 * k, 0, 0],
      [`${s}UpLeg`, 'Hips', 9 * k, -5, 0], [`${s}Leg`, `${s}UpLeg`, 0, -43, 0],
      [`${s}Foot`, `${s}Leg`, 0, -43, 0], [`${s}ToeBase`, `${s}Foot`, 0, -7, 12],
    ];
  }),
];

export function mixamoGlb(omit: string[] = [], extra: object = {}) {
  const joints = JOINTS.filter(([n, p]) => !omit.includes(n) && !(p && omit.includes(p)));
  const index = (name: string) => joints.findIndex((j) => j[0] === name) + 1;
  const nodes = [
    { name: 'Armature', scale: [0.01, 0.01, 0.01], children: [index('Hips')] },
    ...joints.map(([name, , x, y, z]) => {
      const children = joints.filter((j) => j[1] === name).map((j) => index(j[0]));
      return { name: `mixamorig:${name}`, translation: [x, y, z], ...(children.length ? { children } : {}) };
    }),
  ];
  // 左上臂繞 Z 軸轉 90 度：由水平向外變成筆直向上
  const h = Math.SQRT1_2;
  const bin = Buffer.from(new Float32Array([0, 1, 0, 0, 0, 1, 0, 0, h, h]).buffer);
  const gltf = {
    asset: { version: '2.0' },
    ...extra,
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    animations: [
      {
        name: 'raise',
        samplers: [{ input: 0, output: 1 }],
        channels: [{ sampler: 0, target: { node: index('LeftArm'), path: 'rotation' } }],
      },
    ],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 32 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 1, componentType: 5126, count: 2, type: 'VEC4' },
    ],
  };
  const text = Buffer.from(JSON.stringify(gltf));
  const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const chunk = (type: number, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(data.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, data]);
  };
  const body = Buffer.concat([chunk(0x4e4f534a, json), chunk(0x004e4942, bin)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([header, body]);
}
