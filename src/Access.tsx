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
  return <main className="loginPage" lang="ko">
    <div className="loginSheet">
      <svg className="growthIcon" viewBox="0 0 240 156" aria-hidden="true">
        <defs>
          <linearGradient id="gold"><stop stopColor="#df8919"/><stop offset=".3" stopColor="#ffca53"/><stop offset="1" stopColor="#ee9e23"/></linearGradient>
          <linearGradient id="leaf" x2="1" y2="1"><stop stopColor="#58d6a6"/><stop offset="1" stopColor="#007357"/></linearGradient>
          <g id="coin">
            <path fill="url(#gold)" d="M-44 0v10a44 13 0 0 0 88 0V0Z"/>
            <ellipse rx="44" ry="13" fill="#fff0ae"/>
            <ellipse rx="41" ry="11" fill="#ffd467"/>
          </g>
          <path id="star" d="M0-11Q1-1 9 0Q1 1 0 11Q-1 1-9 0Q-1-1 0-11" fill="#f4b537"/>
        </defs>
        <ellipse cx="120" cy="134" rx="90" ry="11" fill="#daf1e6"/>
        <use href="#coin" x="112" y="112"/>
        <use href="#coin" x="112" y="98"/>
        <use href="#coin" x="112" y="84"/>
        <path d="M112 84Q109 55 133 35M114 63L95 48" fill="none" stroke="#087759" strokeWidth="5" strokeLinecap="round"/>
        <path d="M119 53Q111 11 168 9Q167 59 119 53" fill="url(#leaf)"/>
        <path d="M110 61Q65 65 63 25Q110 22 110 61" fill="#26b891"/>
        <path d="M119 53L148 27M110 61L82 40" stroke="#006c51" strokeWidth="3" strokeLinecap="round" opacity=".5"/>
        <circle cx="162" cy="108" r="31" fill="#e99924"/>
        <circle cx="159" cy="106" r="30" fill="#ffde77" stroke="#fff2b1" strokeWidth="3"/>
        <path d="M145 96l7 21 7-21 7 21 7-21M143 105h32" stroke="#b36b09" strokeWidth="3.6" fill="none" strokeLinejoin="round" strokeLinecap="round"/>
        <use href="#star" x="46" y="75"/><use href="#star" x="188" y="52"/>
        <circle cx="205" cy="81" r="3" fill="#7ad3b4"/>
      </svg>
      <h1>이서준서네 부자되기</h1>
      <p role="status">{state.message}</p>
      {state.uid ? <>
        <div className="loginUid">내 UID<br/><code>{state.uid}</code></div>
        <button className="accountAction" disabled={state.busy} onClick={() => location.reload()}>다시 확인</button>
        {exit}
      </> : <button className="googleEntry" onClick={login} disabled={state.busy}>
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M23.5 12.3q0-1.2-.2-2.3H12v4.6h6.45a5.5 5.5 0 0 1-2.39 3.59v3h3.87c2.27-2.1 3.57-5.17 3.57-8.89"/>
          <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.81l-3.87-3A7.2 7.2 0 0 1 5.2 14.3H1.2v3.1A12 12 0 0 0 12 24"/>
          <path fill="#FBBC05" d="M5.2 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8Z"/>
          <path fill="#EA4335" d="M12 4.7q2.8 0 4.62 1.8L20.1 3A12 12 0 0 0 1.2 6.6l4 3.1a7.2 7.2 0 0 1 6.8-5"/>
        </svg>
        Google 계정으로 로그인
      </button>}
    </div>
  </main>
}
