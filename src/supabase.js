import { createClient } from '@supabase/supabase-js'

/* global __CLOUDVAULT__ */
export const config = __CLOUDVAULT__
export const supabase = config ? createClient(config.url, config.key) : null

// Activity reporting is best effort and must never block the user's operation.
export function noteActivity() {
  void supabase.rpc('cloudvault_activity').then(({ error }) => {
    if (error) console.warn('CloudVault activity update failed')
  }, () => console.warn('CloudVault activity update failed'))
}
