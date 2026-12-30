import { useQueryClient } from '@tanstack/react-query'
import { authKeys, type CurrentUser } from '../../api/auth'
import { ApiError } from '../../api/client'
import { uploadVesselPhoto, type VesselPhoto } from '../../api/company'
import { useAuth } from '../../auth/AuthContext'

export const maxPhotos = 10

export async function validatePhoto(file: File) {
  if (
    !/\.(jpe?g|png|webp)$/i.test(file.name) ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  )
    return 'Odaberite JPG, PNG ili WebP.'
  if (file.size > 5 * 1024 * 1024) return 'Odaberite fotografiju do 5 MB.'
  try {
    // The browser can also decode e.g. a GIF renamed to .jpg. Check the actual
    // format before decoding, rather than trusting the name and MIME alone.
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    const signature = String.fromCharCode(...header)
    const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255
    const png = signature.startsWith('\x89PNG\r\n\x1a\n')
    const webp = signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP'
    if (!jpeg && !png && !webp) return 'Odaberite sliku u formatu JPG, PNG ili WebP.'
    const bitmap = await createImageBitmap(file)
    bitmap.close()
  } catch {
    return 'Slika se ne može otvoriti. Odaberite drugu datoteku.'
  }
}

export function photoError(error: unknown) {
  if (error instanceof ApiError && error.status === 404)
    return 'Plovilo ili fotografija više nisu dostupni.'
  if (error instanceof ApiError && error.code !== 'error')
    return (
      Object.values(error.errors ?? {})
        .flat()
        .join(' ') || error.message
    )
  return 'Provjerite vezu i popis fotografija prije ponovnog pokušaja.'
}

export function usePhotoUpload() {
  const client = useQueryClient()
  const { user } = useAuth()
  return async (id: number, files: File[], progress: (message: string) => void) => {
    const uploaded: VesselPhoto[] = []
    const failures: string[] = []
    for (const [index, file] of files.entries()) {
      // A previous request may finish after another account has signed in.
      if (!user || client.getQueryData<CurrentUser>(authKeys.me())?.id !== user.id) break
      progress(`Prijenos ${index + 1} od ${files.length} – ${file.name}`)
      try {
        uploaded.push(await uploadVesselPhoto(id, file))
      } catch (error) {
        failures.push(`${file.name} – ${photoError(error)}`)
        if (
          !(error instanceof ApiError) ||
          error.status >= 500 ||
          [401, 403, 404].includes(error.status)
        ) {
          for (const skipped of files.slice(index + 1))
            failures.push(`${skipped.name} – prijenos nije pokrenut.`)
          break
        }
      }
    }
    return { uploaded, failures }
  }
}
