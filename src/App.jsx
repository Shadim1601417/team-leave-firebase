import { useState } from 'react';
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { auth } from './firebase';

export default function App() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('');

  const handleSignup = async (e) => {
    e.preventDefault();
    setStatus('Creating...');
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      setStatus(`Success: ${cred.user.email}`);
    } catch (err) {
      setStatus(`Error: ${err.code} — ${err.message}`);
    }
  };

  return (
    <form onSubmit={handleSignup} style={{ maxWidth: 360, margin: '40px auto', display: 'grid', gap: 12 }}>
      <h3>Test Signup</h3>
      <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <input type="password" placeholder="Password (6+ chars)" value={password} onChange={(e) => setPassword(e.target.value)} required />
      <button type="submit">Create account</button>
      {status && <p>{status}</p>}
    </form>
  );
}
