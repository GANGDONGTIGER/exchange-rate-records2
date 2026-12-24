import { useEffect, useState } from 'react'
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth'
import { doc, getDocFromServer } from 'firebase/firestore'
import { db } from './firebase'
import App from './App'
import './Access.css'

const auth = getAuth(db.app)
for (const key of ['cached_records','cached_allRecords','cached_analytics']) {
  try { localStorage.removeItem(key) } catch { /* Browser storage disabled */ }
}

type Role = 'SW' | 'HR'
type State = { uid?: string, role?: Role, message: string, busy?: boolean }

async function checkRole(uid: string): Promise<Role | undefined> {
  // Only the matching user can read this virtual path. No document is required.
  for (const role of ['SW','HR'] as const) {
    try {
      await getDocFromServer(doc(db, 'accessCheck', role, 'users', uid))
      return role
    } catch (error) {
      if ((error as {code?: string}).code !== 'permission-denied') throw error
    }
  }
}

export default function Access() {
  const [state, setState] = useState<State>({ message: '계정 확인 중…', busy: true })
  useEffect(() => {
    let active = true
    const unsubscribe = onAuthStateChanged(auth, async user => {
      if (!user) {
        setState({ message: '등록된 Google 계정으로 로그인해 주세요.' })
        return
      }
      const uid = user.uid
      setState({ uid, message: '접근 권한 확인 중…', busy: true })
      let next: State
      try {
        const role = await checkRole(uid)
        next = { uid, role, message: '접근 권한이 없어요. 첫 등록 시 아래 UID를 확인해 주세요.' }
      } catch {
        next = { uid, message: '권한을 확인하지 못했어요. 네트워크 연결을 확인해 주세요.' }
      }
      if (active && auth.currentUser?.uid === uid) setState(next)
    })
    return () => { active = false; unsubscribe() }
  }, [])

  async function login() {
    setState({ message: '로그인 중…', busy: true })
    try {
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      await signInWithPopup(auth, provider)
    } catch {
      if (!auth.currentUser) setState({ message: '로그인이 완료되지 않았어요. 팝업 허용 후 다시 시도해 주세요.' })
    }
  }

  async function logout() {
    setState({ uid: state.uid, message: '로그아웃 중…', busy: true })
    try { await signOut(auth) }
    catch { setState({ uid: state.uid, message: '로그아웃에 실패했어요. 다시 시도해 주세요.' }) }
  }

  const exit = <button className="accountAction" onClick={logout} disabled={state.busy}>로그아웃</button>
  if (state.role) return <>
    <div className="accountBar">{state.role} 계정 {exit}</div>
    <App key={state.uid} defaultTrader={state.role} />
  </>
  return <main className="accessPanel">
    <h1>투자 기록</h1>
    <p role="status">{state.message}</p>
    {state.uid ? <>
      <p>내 UID<br/><code>{state.uid}</code></p>
      <button className="accountAction" disabled={state.busy} onClick={() => location.reload()}>다시 확인</button>
      {exit}
    </> : <button className="accountAction" onClick={login} disabled={state.busy}>Google 계정으로 로그인</button>}
  </main>
}
