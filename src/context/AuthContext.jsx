import { useState, useEffect } from 'react'
import { AuthContext } from './useAuth'
import { supabase, noteActivity } from '../supabase'

function profile(session) {
  const user = session?.user
  if (!user) return null
  const name = user.user_metadata?.name
  return { id: user.id, name: typeof name === 'string' && name.trim() ? name : user.email }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(Boolean(supabase))

  useEffect(() => {
    if (!supabase) return
    let timer
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(profile(session))
      setLoading(false)
      // Defer the RPC until Supabase Auth releases its session lock.
      clearTimeout(timer)
      if (session && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
        timer = setTimeout(noteActivity, 0)
      }
    })
    return () => {
      clearTimeout(timer)
      data.subscription.unsubscribe()
    }
  }, [])

  async function login(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) throw error
    setUser(profile(data.session))
  }

  async function register(name, email, password) {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(), password,
      options: { data: { name: name.trim() }, emailRedirectTo: window.location.origin }
    })
    if (error) throw error
    if (data.session) setUser(profile(data.session))
    return Boolean(data.session)
  }

  async function logout() {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) throw error
    setUser(null)
  }

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, configured: Boolean(supabase) }}>
      {children}
    </AuthContext.Provider>
  )
}
