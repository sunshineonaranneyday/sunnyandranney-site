import { post } from '@/lib/time-clock/admin-client';

const MAX_DIMENSION = 512;
const JPEG_QUALITY = 0.86;

export interface AvatarUploadResult {
  ok: boolean;
  error?: string;
  avatarUrl?: string | null;
  hasCustom?: boolean;
  hasWebsite?: boolean;
}

/**
 * Downscales any chosen image file to a crisp <=512px JPEG and returns `{ type, data }`
 * ready for `/api/admin/staff-avatar/`.
 */
export async function prepareAvatarFile(file: File): Promise<{ type: 'image/jpeg'; data: string }> {
  const bitmap = await loadImage(file);
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height, 1));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Browser could not resize this photo.');
  ctx.drawImage(bitmap.source, 0, 0, width, height);
  bitmap.cleanup();

  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('Could not encode this photo.');
  return { type: 'image/jpeg', data: dataUrl.slice(comma + 1) };
}

function loadImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that photo.'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, cleanup: () => {} });
      img.onerror = () => reject(new Error('That file does not look like a photo.'));
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadStaffAvatar(registerStaffId: string, file: File): Promise<AvatarUploadResult> {
  try {
    const photo = await prepareAvatarFile(file);
    const { data, error } = await post<{
      ok: boolean;
      staff?: { avatar_url?: string | null; has_custom_avatar?: boolean; has_website_avatar?: boolean } | null;
    }>('/api/admin/staff-avatar/', { registerStaffId, photo });
    if (!data?.ok) return { ok: false, error: error || 'Could not save the photo.' };
    return {
      ok: true,
      avatarUrl: data.staff?.avatar_url ?? null,
      hasCustom: Boolean(data.staff?.has_custom_avatar),
      hasWebsite: Boolean(data.staff?.has_website_avatar),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not prepare that photo.' };
  }
}

export async function clearStaffAvatar(registerStaffId: string): Promise<AvatarUploadResult> {
  const { data, error } = await post<{
    ok: boolean;
    staff?: { avatar_url?: string | null; has_custom_avatar?: boolean; has_website_avatar?: boolean } | null;
  }>('/api/admin/staff-avatar/', { registerStaffId, clear: true });
  if (!data?.ok) return { ok: false, error: error || 'Could not remove the photo.' };
  return {
    ok: true,
    avatarUrl: data.staff?.avatar_url ?? null,
    hasCustom: Boolean(data.staff?.has_custom_avatar),
    hasWebsite: Boolean(data.staff?.has_website_avatar),
  };
}
