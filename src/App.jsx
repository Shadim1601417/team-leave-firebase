import { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db } from './firebase';

export default function App() {
  const [user, setUser] = useState(null);
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const [leaveType, setLeaveType] = useState('Casual');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [leaves, setLeaves] = useState([]);
  const [msg, setMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (current) => {
      setUser(current);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!user) {
      setLeaves([]);
      return;
    }
    const q = query(
      collection(db, 'leaveRequests'),
      where('userId', '==', user.uid)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        rows.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
        setLeaves(rows);
      },
      (err) => setMsg(`Load error: ${err.message}`)
    );
    return unsub;
  }, [user]);

  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      if (mode === 'signup') {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
      setEmail('');
      setPassword('');
    } catch (err) {
      setAuthError(err.message);
    }
  };

  const handleLeaveSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setMsg('');
    setSubmitting(true);
    try {
      await addDoc(collection(db, 'leaveRequests'), {
        userId: user.uid,
        userEmail: user.email,
        leaveType,
        startDate,
        endDate,
        reason: reason.trim(),
        status: 'Pending',
        createdAt: serverTimestamp(),
      });
      setStartDate('');
      setEndDate('');
      setReason('');
      setMsg('Leave request submitted.');
    } catch (err) {
      setMsg(`Error: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    setMsg('');
    try {
      await deleteDoc(doc(db, 'leaveRequests', id));
      setMsg('Request deleted.');
    } catch (err) {
      setMsg(`Delete error: ${err.message}`);
    }
  };

  if (!user) {
    return (
      <div style={{ maxWidth: 380, margin: '48px auto', padding: 16, fontFamily: 'sans-serif' }}>
        <h2>Team Leave — {mode === 'login' ? 'Sign In' : 'Sign Up'}</h2>
        <form onSubmit={handleAuth} style={{ display: 'grid', gap: 10 }}>
          <input
            type="email"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <input
            type="password"
            placeholder="Password (6+ chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button type="submit">{mode === 'login' ? 'Sign In' : 'Create Account'}</button>
        </form>
        {authError && <p style={{ color: 'crimson' }}>{authError}</p>}
        <button
          type="button"
          onClick={() => {
            setMode(mode === 'login' ? 'signup' : 'login');
            setAuthError('');
          }}
          style={{ marginTop: 12 }}
        >
          {mode === 'login' ? 'Need an account? Sign Up' : 'Have an account? Sign In'}
        </button>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 520, margin: '32px auto', padding: 16, fontFamily: 'sans-serif' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0 }}>Team Leave</h2>
          <small>{user.email}</small>
        </div>
        <button onClick={() => signOut(auth)}>Sign Out</button>
      </div>

      <form onSubmit={handleLeaveSubmit} style={{ display: 'grid', gap: 10, marginTop: 20 }}>
        <select value={leaveType} onChange={(e) => setLeaveType(e.target.value)}>
          <option value="Casual">Casual Leave</option>
          <option value="Sick">Sick Leave</option>
          <option value="Earned">Earned Leave</option>
        </select>
        <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
        <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
        <input
          type="text"
          placeholder="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
        />
        <button type="submit" disabled={submitting}>
          {submitting ? 'Submitting...' : 'Submit Leave Request'}
        </button>
      </form>
      {msg && <p>{msg}</p>}

      <h3 style={{ marginTop: 28 }}>My Requests</h3>
      {leaves.length === 0 ? (
        <p>No leave requests yet.</p>
      ) : (
        <ul style={{ paddingLeft: 18 }}>
          {leaves.map((item) => (
            <li
              key={item.id}
              style={{
                marginBottom: 12,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'flex-start',
                gap: 12,
              }}
            >
              <div>
                <strong>{item.leaveType}</strong> ({item.startDate} to {item.endDate}) — {item.status}
                <br />
                <small>{item.reason}</small>
              </div>
              <button type="button" onClick={() => handleDelete(item.id)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
