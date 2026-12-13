// Only values intended for the browser may be returned here.
export function publicConfig(env) {
  const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL
  const key = env.SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY
  if (!url && !key) return null
  if (!url || !key) throw Error('Set both the Supabase URL and a publishable or anon key.')
  const origin = new URL(url)
  if (origin.protocol !== 'https:' || origin.username || origin.password) {
    throw Error('Expected a secure Supabase URL.')
  }
  if (!key.startsWith('sb_publishable_')) {
    let role
    try { role = JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role } catch {}
    if (role !== 'anon') throw Error('Expected a Supabase publishable or anon key.')
  }
  return { url: origin.origin, key }
}
