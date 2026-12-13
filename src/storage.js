import { supabase, config, noteActivity } from './supabase'
import { displayName, storageName, maxSize, maxTotal } from './fileNames.mjs'

const bucket = 'cloudvault'
const vault = () => supabase.storage.from(bucket)

export async function listFiles(uid) {
  const files = []
  const limit = 100
  for (let offset = 0; ; offset += limit) {
    const { data, error } = await vault().list(uid, {
      limit, offset, sortBy: { column: 'name', order: 'asc' }
    })
    if (error) throw error
    for (const item of data) {
      if (!item.id) continue
      files.push({
        _id: item.id, key: uid + '/' + item.name,
        originalName: displayName(item.name),
        size: Number(item.metadata?.size ?? 0),
        mimetype: item.metadata?.mimetype || 'application/octet-stream',
        uploadedAt: item.created_at
      })
    }
    if (data.length < limit) break
  }
  noteActivity()
  return files.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
}

export async function uploadFile(uid, file, used, onProgress) {
  if (file.size > maxSize) throw Error('Select a file of 50 MB or less.')
  if (used + file.size > maxTotal) throw Error('This upload would exceed the 500 MB storage limit.')
  const { data: { session }, error } = await supabase.auth.getSession()
  if (error || session?.user.id !== uid) throw Error('Please sign in again.')

  // Send bytes directly to Storage to preserve upload progress and avoid function body limits.
  const path = [bucket, uid, storageName(file.name)].join('/')
  await new Promise((resolve, reject) => {
    const req = new XMLHttpRequest()
    req.upload.onprogress = event => {
      if (event.lengthComputable && event.total) onProgress(Math.round(100 * event.loaded / event.total))
    }
    req.open('POST', config.url + '/storage/v1/object/' + path)
    req.setRequestHeader('apikey', config.key)
    req.setRequestHeader('Authorization', 'Bearer ' + session.access_token)
    req.setRequestHeader('Content-Type', file.type || 'application/octet-stream')
    req.setRequestHeader('x-upsert', 'false')
    req.onerror = () => reject(Error('Upload interrupted. Check your connection and try again.'))
    req.onload = () => {
      if (req.status >= 200 && req.status < 300) resolve()
      else reject(Error('Upload failed. Refresh to check your storage and try again.'))
    }
    req.send(file)
  })
  noteActivity()
}

export async function downloadFile(key) {
  const { data, error } = await vault().download(key)
  if (error) throw error
  noteActivity()
  return data
}

export async function deleteFile(key) {
  const { data, error } = await vault().remove([key])
  if (error || !data?.length) throw Error('Delete failed')
  noteActivity()
}
