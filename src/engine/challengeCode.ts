/**
 * 挑战码纯函数编解码器：不依赖 GameCore/Canvas，供客户端与内容 seed 脚本共用。
 * 与 GameCore.encodeChallengeCode 的量化规则必须保持一致。
 */
export interface CodablePhysicsConfig {
  gravity: number;
  wobbleSpeed: number;
  wobbleRange: number;
  friction: number;
  bounciness: number;
  windMax?: number;
  platterMoveAmp?: number;
  labMode?: number;
}

const BASE36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function clampPhysicsConfig(cfg: CodablePhysicsConfig): CodablePhysicsConfig {
  return {
    gravity: Math.round(Math.max(0.55, Math.min(2.4, cfg.gravity)) * 20) / 20,
    wobbleSpeed: Math.round(Math.max(1.2, Math.min(3.8, cfg.wobbleSpeed)) * 10) / 10,
    wobbleRange: Math.round(Math.max(70, Math.min(130, cfg.wobbleRange))),
    friction: Math.round(Math.max(0.45, Math.min(1.5, cfg.friction)) * 20) / 20,
    bounciness: Math.round(Math.max(0.05, Math.min(0.55, cfg.bounciness)) * 20) / 20,
    windMax: Math.round(Math.max(0, Math.min(120, cfg.windMax ?? 0)) / 5) * 5,
    platterMoveAmp: Math.round(Math.max(0, Math.min(36, cfg.platterMoveAmp ?? 0)) / 2) * 2,
    labMode: Math.max(0, Math.min(3, Math.round(cfg.labMode ?? 0))),
  };
}

export function encodePhysicsCode(cfg: CodablePhysicsConfig): string {
  const c = clampPhysicsConfig(cfg);
  const gIdx = Math.min(35, Math.max(0, Math.round(((c.gravity - 0.55) / 1.85) * 35)));
  const wIdx = Math.min(35, Math.max(0, Math.round(((c.wobbleSpeed - 1.2) / 2.6) * 35)));
  const rIdx = Math.min(35, Math.max(0, Math.round(((c.wobbleRange - 70) / 60) * 35)));
  const fIdx = Math.min(35, Math.max(0, Math.round(((c.friction - 0.45) / 1.05) * 35)));
  const bIdx = Math.min(35, Math.max(0, Math.round(((c.bounciness - 0.05) / 0.5) * 35)));
  const windVal = c.windMax ?? 0;
  const platterVal = c.platterMoveAmp ?? 0;
  const modeVal = c.labMode ?? 0;

  if (windVal === 0 && platterVal === 0 && modeVal === 0) {
    const check = (gIdx * 3 + wIdx * 5 + rIdx * 7 + fIdx * 11 + bIdx * 13) % 36;
    return (
      'PZ-' +
      BASE36[gIdx] +
      BASE36[wIdx] +
      BASE36[rIdx] +
      BASE36[fIdx] +
      BASE36[bIdx] +
      BASE36[check]
    );
  }

  const windIdx = Math.min(35, Math.max(0, Math.round((windVal / 120) * 35)));
  const platterIdx = Math.min(35, Math.max(0, Math.round(platterVal)));
  const modeIdx = Math.min(3, Math.max(0, modeVal));
  const check9 =
    (gIdx * 3 +
      wIdx * 5 +
      rIdx * 7 +
      fIdx * 11 +
      bIdx * 13 +
      windIdx * 17 +
      platterIdx * 19 +
      modeIdx * 23) %
    36;

  return (
    'PZ-' +
    BASE36[gIdx] +
    BASE36[wIdx] +
    BASE36[rIdx] +
    BASE36[fIdx] +
    BASE36[bIdx] +
    BASE36[windIdx] +
    BASE36[platterIdx] +
    BASE36[modeIdx] +
    BASE36[check9]
  );
}
