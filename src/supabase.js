import { createClient } from '@supabase/supabase-js'

/* global __CLOUDVAULT__ */
export const config = __CLOUDVAULT__
export const supabase = config ? createClient(config.url, config.key) : null
