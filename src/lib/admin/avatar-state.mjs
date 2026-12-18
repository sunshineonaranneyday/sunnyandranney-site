/**
 * Pure state helpers for avatar `<img>` progressive loading and error fallback.
 *
 * Photos stay visible by default (`opacity: 1`) so an already-cached image,
 * pre-hydration render, or browser timing quirk never leaves an avatar invisible.
 * Only images that are actively loading (`!complete`) take the `.pending` fade-in
 * class, and only genuinely failed images (`complete && naturalWidth === 0` with a
 * resolved `currentSrc`) are hidden so the initials underneath stay visible.
 */

/**
 * True when an `<img>` has already finished with a load error before JS bound its listeners.
 * Requires a non-empty `currentSrc` so an image whose fetch has not started yet is never hidden.
 *
 * @param {{ complete?: boolean, naturalWidth?: number, currentSrc?: string } | null | undefined} img
 */
export function avatarLoadFailed(img) {
  return Boolean(img && img.complete && img.naturalWidth === 0 && img.currentSrc);
}

/**
 * True when an `<img>` is still loading and should fade in with `.pending` once it finishes.
 *
 * @param {{ complete?: boolean } | null | undefined} img
 */
export function shouldPendAvatar(img) {
  return Boolean(img && !img.complete);
}
