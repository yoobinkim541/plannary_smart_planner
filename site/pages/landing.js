// site/pages/landing.js -- landing.html 전용: 히어로 데모 루프, 스크롤 연동 쇼케이스
(function () {
    'use strict';

    var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /* ---------- Hero: scroll-linked tilt (--hp: 0 at top, 1 after ~70% of the viewport) ---------- */
    var hero = document.querySelector('[data-hero]');

    /* ---------- Hero demo: type a task, add it, check one off, loop ---------- */
    var demo = document.querySelector('[data-demo]');
    var demoTimers = [];
    var demoRunning = false;

    function demoEls() {
        return {
            type: demo.querySelector('[data-demo-type]'),
            enter: demo.querySelector('[data-demo-enter]'),
            slot: demo.querySelector('[data-demo-new]'),
            check: demo.querySelector('[data-demo-check]'),
            count: demo.querySelector('[data-demo-count]'),
            pct: demo.querySelector('[data-demo-pct]'),
            total: demo.querySelector('[data-demo-total]'),
        };
    }

    function demoReset(el) {
        el.type.textContent = '';
        el.enter.classList.remove('is-pressed');
        el.slot.classList.remove('is-shown');
        el.check.classList.remove('is-done');
        el.count.textContent = '3개 중 1개 완료';
        el.pct.textContent = '0%';
        el.total.textContent = '7';
        demo.classList.remove('is-fading');
    }

    function demoFinal(el) {
        el.slot.classList.add('is-shown');
        el.check.classList.add('is-done');
        el.count.textContent = '4개 중 2개 완료';
        el.pct.textContent = '100%';
        el.total.textContent = '8';
    }

    function at(ms, fn) { demoTimers.push(setTimeout(fn, ms)); }

    function demoCycle() {
        var el = demoEls();
        demoReset(el);
        var text = '보고서 6쪽 작성';
        for (var i = 1; i <= text.length; i++) {
            (function (n) { at(500 + n * 95, function () { el.type.textContent = text.slice(0, n); }); })(i);
        }
        var typed = 500 + text.length * 95;
        at(typed + 350, function () { el.enter.classList.add('is-pressed'); });
        at(typed + 550, function () {
            el.enter.classList.remove('is-pressed');
            el.type.textContent = '';
            el.slot.classList.add('is-shown');
            el.count.textContent = '4개 중 1개 완료';
            el.total.textContent = '8';
        });
        at(typed + 1900, function () {
            el.check.classList.add('is-done');
            el.count.textContent = '4개 중 2개 완료';
            el.pct.textContent = '100%';
        });
        at(typed + 5200, function () { demo.classList.add('is-fading'); });
        at(typed + 5700, demoCycle);
    }

    function demoStart() {
        if (demoRunning) return;
        demoRunning = true;
        demoCycle();
    }

    function demoStop() {
        demoRunning = false;
        demoTimers.forEach(clearTimeout);
        demoTimers = [];
        demo.classList.remove('is-fading');
    }

    if (demo) {
        if (reduceMotion) {
            demoFinal(demoEls());
        } else if ('IntersectionObserver' in window) {
            new IntersectionObserver(function (entries) {
                entries.forEach(function (entry) { entry.isIntersecting ? demoStart() : demoStop(); });
            }, { threshold: 0.25 }).observe(demo);
        } else {
            demoStart();
        }
    }

    /* ---------- Showcase: steps drive the sticky product stage ---------- */
    var steps = Array.prototype.slice.call(document.querySelectorAll('[data-step]'));
    var stepList = document.querySelector('[data-steps]');
    var stage = document.querySelector('[data-stage]');
    var screens = stage ? Array.prototype.slice.call(stage.querySelectorAll('[data-screen]')) : [];
    var navItems = stage ? Array.prototype.slice.call(stage.querySelectorAll('[data-nav]')) : [];
    var crumb = stage ? stage.querySelector('[data-crumb]') : null;
    var crumbs = ['작업', '프로젝트', '노트', '포스트잇', '홈'];
    var active = 0;

    function setActive(index) {
        if (index === active) return;
        active = index;
        steps.forEach(function (s, i) { s.classList.toggle('is-active', i === index); });
        screens.forEach(function (s, i) { s.classList.toggle('is-active', i === index); });
        navItems.forEach(function (n) { n.classList.toggle('is-on', Number(n.dataset.nav) === index); });
        if (crumb) {
            crumb.classList.add('is-swapping');
            setTimeout(function () {
                crumb.textContent = crumbs[index];
                crumb.classList.remove('is-swapping');
            }, 140);
        }
    }

    // Today's date and week strip on the home screen
    var today = new Date();
    var todayEl = document.querySelector('[data-today]');
    if (todayEl) {
        todayEl.textContent = today.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
    }
    var week = document.querySelector('[data-week]');
    if (week) {
        var labels = ['일', '월', '화', '수', '목', '금', '토'];
        var html = '';
        for (var d = -3; d <= 3; d++) {
            var day = new Date(today);
            day.setDate(today.getDate() + d);
            html += '<span class="' + (d === 0 ? 'is-today' : '') + '"><small>' + labels[day.getDay()] + '</small><b>' + day.getDate() + '</b>' +
                (d === 0 ? '<i></i><i></i>' : d === 1 || d === 3 ? '<i></i>' : '') + '</span>';
        }
        week.innerHTML = html;
    }

    /* ---------- One rAF-throttled scroll handler for hero tilt + showcase ---------- */
    var ticking = false;

    function onScroll() {
        ticking = false;
        var vh = window.innerHeight;

        if (hero && !reduceMotion) {
            var hp = Math.min(1, Math.max(0, window.scrollY / (vh * 0.7)));
            hero.style.setProperty('--hp', hp.toFixed(3));
        }

        if (steps.length && stepList) {
            var line = vh * (window.innerWidth <= 1024 ? 0.8 : 0.5);
            var index = 0;
            for (var i = 0; i < steps.length; i++) {
                if (steps[i].getBoundingClientRect().top <= line) index = i;
            }
            setActive(index);

            var r = stepList.getBoundingClientRect();
            var progress = Math.min(1, Math.max(0, (line - r.top) / r.height));
            stepList.style.setProperty('--progress', progress.toFixed(3));
        }
    }

    function requestTick() {
        if (!ticking) {
            ticking = true;
            requestAnimationFrame(onScroll);
        }
    }

    window.addEventListener('scroll', requestTick, { passive: true });
    window.addEventListener('resize', requestTick);
    document.documentElement.classList.add('js');
    onScroll();
})();
