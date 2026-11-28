// "로그인 없이 둘러보기" buttons ([data-guest-start]) on landing, login and signup pages.
document.querySelectorAll('[data-guest-start]').forEach((button) => {
    button.addEventListener('click', async (event) => {
        event.preventDefault();
        if (button.dataset.busy) return;
        button.dataset.busy = '1';
        const label = button.textContent;
        button.textContent = '체험 공간 만드는 중…';
        try {
            const response = await fetch('/api/auth/guest', {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}',
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
            window.location.replace('/');
        } catch (error) {
            button.textContent = label;
            delete button.dataset.busy;
            alert('둘러보기를 시작하지 못했어요: ' + error.message);
        }
    });
});
