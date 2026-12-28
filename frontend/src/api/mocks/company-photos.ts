// In-memory stand-in for the vessel photo endpoints until #211 is merged. Only api/company.ts
// imports it. Photos live in this browser tab and are lost on reload.

import type { VesselPhoto } from '../catalog'
import { ApiError, apiGet } from '../client'

// Same limits as backend/config/validators.py and #211.
const MAX_PHOTOS = 10
const MAX_SIZE_MB = 5
const ALLOWED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp']

const PLACEHOLDERS = [1, 2, 3].map((n) => `/mock-photos/vessel-${n}.svg`)

const photosByVessel = new Map<number, VesselPhoto[]>()
// One counter for placeholder and uploaded photos, so every photo id is unique.
let nextPhotoId = 1

// Each pre-existing vessel starts with 1–3 placeholder photos, the same count on every load.
function photosOf(vesselId: number): VesselPhoto[] {
  let photos = photosByVessel.get(vesselId)
  if (!photos) {
    const count = (vesselId % PLACEHOLDERS.length) + 1
    photos = PLACEHOLDERS.slice(0, count).map((url, index) => ({
      id: nextPhotoId++,
      image: url,
      thumbnail: url,
      sort_order: index,
    }))
    photosByVessel.set(vesselId, photos)
  }
  return photos
}

// The real company endpoint answers 401, 403 or 404 exactly as the photo endpoints will.
async function requireOwnVessel(vesselId: number): Promise<void> {
  await apiGet(`/api/company/vessels/${vesselId}/`)
}

function invalid(field: string, message: string): never {
  throw new ApiError(400, 'Uneseni podaci nisu ispravni.', 'invalid', { [field]: [message] })
}

function notFound(): never {
  throw new ApiError(404, 'Traženi podaci nisu dostupni.', 'not_found')
}

async function validateImage(file: File): Promise<void> {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!ALLOWED_EXTENSIONS.includes(extension)) {
    invalid('image', `Dopuštene su samo datoteke ${ALLOWED_EXTENSIONS.join(', ')}.`)
  }
  if (!file.type.startsWith('image/')) {
    invalid('image', 'Datoteka nije ispravna slika.')
  }
  if (file.size > MAX_SIZE_MB * 1024 * 1024) {
    invalid('image', `Datoteka je prevelika. Najveća dopuštena veličina je ${MAX_SIZE_MB} MB.`)
  }
  // The MIME type comes from the file name, so only decoding proves the content is an image,
  // like Pillow's check on the backend.
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    invalid('image', 'Datoteka nije ispravna slika.')
  }
  bitmap.close()
}

function copy(photos: VesselPhoto[]): VesselPhoto[] {
  return photos.map((photo) => ({ ...photo }))
}

export const photoMock = {
  initializeEmpty(vesselId: number) {
    photosByVessel.set(vesselId, [])
  },

  // Photos of a vessel whose access the caller has already checked.
  list(vesselId: number): VesselPhoto[] {
    return copy(photosOf(vesselId))
  },

  async upload(vesselId: number, file: File): Promise<VesselPhoto> {
    await requireOwnVessel(vesselId)
    const photos = photosOf(vesselId)
    if (photos.length >= MAX_PHOTOS) {
      invalid('image', `Plovilo može imati najviše ${MAX_PHOTOS} fotografija.`)
    }
    await validateImage(file)
    // The object URL shows the chosen file until the photo is removed.
    const url = URL.createObjectURL(file)
    const lastOrder = photos.reduce((max, photo) => Math.max(max, photo.sort_order), -1)
    const photo = { id: nextPhotoId++, image: url, thumbnail: url, sort_order: lastOrder + 1 }
    photos.push(photo)
    return { ...photo }
  },

  async remove(vesselId: number, photoId: number): Promise<void> {
    await requireOwnVessel(vesselId)
    const photos = photosOf(vesselId)
    const index = photos.findIndex((photo) => photo.id === photoId)
    if (index === -1) notFound()
    const [removed] = photos.splice(index, 1)
    // image and thumbnail share one object URL.
    if (removed.image.startsWith('blob:')) URL.revokeObjectURL(removed.image)
  },

  async reorder(vesselId: number, ids: number[]): Promise<VesselPhoto[]> {
    await requireOwnVessel(vesselId)
    const photos = photosOf(vesselId)
    const known = new Set(photos.map((photo) => photo.id))
    if (
      ids.length !== photos.length ||
      new Set(ids).size !== ids.length ||
      !ids.every((id) => known.has(id))
    ) {
      invalid('ids', 'Popis mora sadržavati točno sve fotografije plovila.')
    }
    const reordered = [...photos]
      .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
      .map((photo, index) => ({ ...photo, sort_order: index }))
    photosByVessel.set(vesselId, reordered)
    return copy(reordered)
  },
}
