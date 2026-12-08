import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { auth } from './firebase.js';
import { createMatchmakingSession } from './services/matchmaking.js';

const CONTINENTS = [
  'Africa',
  'Asia',
  'Europe',
  'North America',
  'South America',
  'Oceania',
  'Antarctica',
];

export default function App() {
  const sessionRef = useRef(null);
  const bottomRef = useRef(null);
  const signingInRef = useRef(false);
  const [user, setUser] = useState(null);
  const [connected, setConnected] = useState(false);
  const [screen, setScreen] = useState('home');
  const [detectedContinent, setDetectedContinent] = useState(null);
  const [geoStatus, setGeoStatus] = useState('loading');
  const [showContinent, setShowContinent] = useState(true);
  const [stranger, setStranger] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();

    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        setConnected(true);
        console.log('Orbit Firebase authenticated:', currentUser.uid);
        return;
      }

      setUser(null);
      setConnected(false);
      if (!signingInRef.current) {
        signingInRef.current = true;
        signInAnonymously(auth)
          .catch((authError) => {
            console.error('Firebase authentication failed:', authError);
            setError(`Firebase sign-in failed: ${authError.message}`);
          })
          .finally(() => {
            signingInRef.current = false;
          });
      }
    });

    fetch('https://ipwho.is/?fields=success,continent', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Location lookup failed');
        return response.json();
      })
      .then((data) => {
        if (data?.success && CONTINENTS.includes(data.continent)) {
          setDetectedContinent(data.continent);
          setGeoStatus('ready');
        } else {
          setGeoStatus('unavailable');
        }
      })
      .catch((lookupError) => {
        if (lookupError.name !== 'AbortError') setGeoStatus('unavailable');
      });

    return () => {
      controller.abort();
      unsubscribeAuth();
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => () => {
    sessionRef.current?.leave();
  }, []);

  function profile() {
    return {
      continent: showContinent ? detectedContinent : null,
      showContinent,
    };
  }

  async function findStranger() {
    const previousSession = sessionRef.current;
    sessionRef.current = null;
    await previousSession?.leave();

    if (!user || !connected) {
      setError('Connecting to Orbit. Please try again in a moment.');
      return;
    }

    setError('');
    setMessages([]);
    setDraft('');
    setStranger(null);
    setScreen('searching');

    const session = createMatchmakingSession({
      uid: user.uid,
      profile: profile(),
      onSearching: () => setScreen('searching'),
      onMatched: (profileData) => {
        setStranger(profileData || { continent: null });
        setMessages([]);
        setDraft('');
        setError('');
        setScreen('chat');
      },
      onMessage: (message) => {
        setMessages((current) => [
          ...current,
          {
            ...message,
            from: message.senderId === user.uid ? 'you' : 'stranger',
          },
        ]);
      },
      onPartnerLeft: () => {
        setScreen('ended');
        setStranger(null);
        setError('The stranger has left the conversation.');
      },
      onError: (message) => setError(message),
    });

    sessionRef.current = session;
    session.start().catch((startError) => {
      setScreen('home');
      setError(startError?.message || 'Could not start matchmaking. Please try again.');
    });
  }

  async function leaveChat() {
    const session = sessionRef.current;
    sessionRef.current = null;
    await session?.leave();
    setScreen('home');
    setMessages([]);
    setStranger(null);
    setDraft('');
    setError('');
  }

  async function nextStranger() {
    const session = sessionRef.current;
    sessionRef.current = null;
    await session?.leave();
    findStranger();
  }

  async function blockStranger() {
    const session = sessionRef.current;
    sessionRef.current = null;
    await session?.block();
    setScreen('ended');
    setStranger(null);
    setError('Stranger blocked on this device.');
  }

  function sendMessage(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || screen !== 'chat') return;
    sessionRef.current?.sendMessage(text);
    setDraft('');
  }

  const regionLabel = stranger?.continent || 'Continent hidden';

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#home" onClick={(event) => { event.preventDefault(); leaveChat(); }}>
          <span className="brand-mark">o</span>
          <span>orbit</span>
        </a>
        <div className="connection"><span className={connected ? 'status-dot online' : 'status-dot'} />{connected ? 'Firebase connected' : 'Connecting…'}</div>
      </header>

      {screen === 'home' && (
        <section className="home-panel">
          <div className="eyebrow"><span className="eyebrow-line" /> RANDOM TEXT CHAT</div>
          <h1>A conversation<br /><em>starts anywhere.</em></h1>
          <p className="intro">Meet a stranger. Talk about anything. When the conversation ends, meet someone new.</p>

          <div className="privacy-card">
            <div className="privacy-heading">
              <div>
                <div className="field-title">Your location label</div>
                <div className="field-description">Only a continent can be displayed. Never your country or city.</div>
              </div>
              <label className="switch" aria-label="Show my continent">
                <input type="checkbox" checked={showContinent} onChange={(event) => setShowContinent(event.target.checked)} />
                <span className="switch-track" />
              </label>
            </div>
            {showContinent ? (
              <div className="detected-region">
                <span className="select-caption">Detected continent</span>
                <strong>{geoStatus === 'ready' ? detectedContinent : geoStatus === 'loading' ? 'Detecting…' : 'Unavailable'}</strong>
              </div>
            ) : (
              <div className="hidden-note"><span className="eye-icon">◉</span> Your continent will be hidden from the other person.</div>
            )}
            <div className="privacy-foot"><span className="lock-icon">▣</span> We use an IP lookup to infer your continent. Your country and city are never shown. IP-based location can be approximate.</div>
          </div>

          <button className="primary-button" onClick={findStranger} disabled={!connected}>
            Find someone <span>↗</span>
          </button>
          {error && <p className="error-text">{error}</p>}
          <p className="fine-print">Text chat only · No account required · You can leave at any time</p>
        </section>
      )}

      {screen === 'searching' && (
        <section className="state-panel">
          <div className="loader-orbit"><span /><span /><span /></div>
          <div className="eyebrow">LOOKING FOR A CONNECTION</div>
          <h2>Finding your<br /><em>next conversation.</em></h2>
          <p>We’re pairing you with the next available person.</p>
          <button className="secondary-button" onClick={leaveChat}>Cancel search</button>
        </section>
      )}

      {screen === 'chat' && (
        <section className="chat-panel">
          <div className="chat-heading">
            <div className="stranger-avatar">?</div>
            <div className="stranger-details">
              <div className="stranger-name">You’re chatting with a stranger</div>
              <div className="stranger-region"><span className="region-dot" /> {regionLabel}</div>
            </div>
            <div className="chat-actions">
              <button className="text-button" onClick={blockStranger} title="Block and disconnect">Block</button>
              <button className="next-button" onClick={nextStranger}>Next <span>→</span></button>
            </div>
          </div>

          <div className="message-area">
            <div className="chat-start-note">You’re connected. Say hello 👋</div>
            {messages.map((message) => (
              <div key={message.id} className={`message-row ${message.from === 'you' ? 'mine' : 'theirs'}`}>
                <div className="message-bubble">{message.text}<span className="message-time">{new Date(message.sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>

          {error && <p className="chat-error">{error}</p>}
          <form className="message-form" onSubmit={sendMessage}>
            <input value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} placeholder="Write a message…" aria-label="Write a message" />
            <button type="submit" disabled={!draft.trim()}>Send <span>↗</span></button>
          </form>
          <button className="leave-link" onClick={leaveChat}>End conversation</button>
        </section>
      )}

      {screen === 'ended' && (
        <section className="state-panel ended-panel">
          <div className="ended-icon">✳</div>
          <div className="eyebrow">CONVERSATION ENDED</div>
          <h2>Every stranger<br /><em>is a new story.</em></h2>
          <p>{error || 'The other person has left the conversation.'}</p>
          <button className="primary-button" onClick={findStranger}>Find someone new <span>↗</span></button>
          <button className="leave-link" onClick={leaveChat}>Back to home</button>
        </section>
      )}

      <footer className="footer"><span>ORBIT</span><span>Be kind. Keep it human.</span><span>TEXT CHAT / 01</span></footer>
    </main>
  );
}
