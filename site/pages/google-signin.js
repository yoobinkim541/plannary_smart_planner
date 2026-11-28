// "Sign in with Google" button for login.html and signup.html.
// Shown only when the server has GOOGLE_CLIENT_ID; the ID token goes to POST /api/auth/google.
(async function () {
    const container = document.getElementById('google-signin');
    const block = document.getElementById('google-signin-block');
    const msg = document.getElementById('auth-msg');
    if (!container || !block) return;
    const config = await fetch('/api/auth/config').then((r) => r.json()).catch(() => ({}));
    if (!config.googleClientId) return;

    const onCredential = async ({ credential }) => {
        try {
            const response = await fetch('/api/auth/google', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ credential }),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
            window.location.replace('/');
        } catch (error) {
            msg.textContent = error.message;
            msg.hidden = false;
        }
    };

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => {
        google.accounts.id.initialize({ client_id: config.googleClientId, callback: onCredential });
        google.accounts.id.renderButton(container, { theme: 'outline', size: 'large', text: 'continue_with', width: 320 });
        block.hidden = false;
    };
    document.head.appendChild(script);
})();
