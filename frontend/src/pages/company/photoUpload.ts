import { ApiError } from '../../api/client'
import { uploadVesselPhoto, type VesselPhoto } from '../../api/company'

export const maxPhotos = 10

export async function validatePhoto(file: File) {
  if (
    !/\.(jpe?g|png|webp)$/i.test(file.name) ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  )
    return 'Odaberite JPG, PNG ili WebP.'
  if (file.size > 5 * 1024 * 1024) return 'Odaberite fotografiju do 5 MB.'
  try {
    const bitmap = await createImageBitmap(file)
    bitmap.close()
  } catch {
    return 'Slika se ne može otvoriti. Odaberite drugu datoteku.'
  }
}

export function photoError(error: unknown) {
  if (error instanceof ApiError && error.code !== 'error')
    return (
      Object.values(error.errors ?? {})
        .flat()
        .join(' ') || error.message
    )
  return 'Provjerite vezu i popis fotografija prije ponovnog pokušaja.'
}

export async function uploadPhotos(id: number, files: File[], progress: (message: string) => void) {
  const uploaded: VesselPhoto[] = []
  const failures: string[] = []
  for (const [index, file] of files.entries()) {
    progress(`Prijenos ${index + 1} od ${files.length} – ${file.name}`)
    try {
      uploaded.push(await uploadVesselPhoto(id, file))
    } catch (error) {
      failures.push(`${file.name} – ${photoError(error)}`)
    }
  }
  return { uploaded, failures }
}
