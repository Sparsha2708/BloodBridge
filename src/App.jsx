import { useEffect, useState } from "react";
import { supabase } from "../supbaseClient";
import ChatApp from "./ChatApp";
import TrustRewardsHub from "./TrustRewardsHub";
import "./chat.css";

const drops = Array.from({ length: 16 }, (_, i) => ({
  "--s": `${22 + ((i * 11) % 44)}px`,
  "--x": `${(i * 6.4) % 100}%`,
  "--t": `${9 + (i % 5) * 3}s`,
  "--d": `-${i * 1.9}s`,
}));

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = still loading
  const [view, setView] = useState("chat");

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setSession(session));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => subscription.unsubscribe();
  }, []);

  const signIn = () => supabase.auth.signInWithOAuth({ provider: "google" });
  const signOut = () => supabase.auth.signOut();

  if (session === undefined) return null;

  if (!session) {
    return (
      <div className="rd-auth">
        <div className="rd-fx" aria-hidden="true">
          {drops.map((s, i) => <i key={i} style={s} />)}
        </div>
        <div className="rd-authbox">
          <span className="rd-drop big" />
          <h1>Be a savior</h1>
          <p>Sign in to chat with donors and requesters.</p>
          <button className="rd-btn" onClick={signIn}>Continue with Google</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", background: "#f9fafb" }}>
      <nav
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "10px 16px",
          background: "#111827",
          color: "#fff",
        }}
      >
        <div style={{ display: "flex", gap: 8 }}>
          <button
            onClick={() => setView("chat")}
            style={{
              padding: "6px 14px",
              cursor: "pointer",
              background: view === "chat" ? "#b91c1c" : "#374151",
              color: "#fff",
              border: "none",
              borderRadius: 6,
              fontWeight: 600,
            }}
          >
            Chat
          </button>
          <button
            onClick={() => setView("trust")}
            style={{
              padding: "6px 14px",
              cursor: "pointer",
              background: view === "trust" ? "#b91c1c" : "#374151",
              color: "#fff",
              border: "none",
              borderRadius: 6,
              fontWeight: 600,
            }}
          >
            Trust, Rewards &amp; Notifications
          </button>
        </div>

        <button
          onClick={signOut}
          style={{
            padding: "6px 12px",
            cursor: "pointer",
            background: "transparent",
            color: "#e5e7eb",
            border: "1px solid #4b5563",
            borderRadius: 6,
            fontSize: 13,
          }}
        >
          Sign out
        </button>
      </nav>

      {view === "chat" ? (
        <ChatApp session={session} onSignOut={signOut} />
      ) : (
        <TrustRewardsHub />
      )}
    </div>
  );
}
