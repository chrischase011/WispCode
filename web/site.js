// Page motion: scroll reveals and the editor demo. Content stays visible when this script does not run.
(() => {
  'use strict';

  const root = document.documentElement;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (!reduced.matches && 'IntersectionObserver' in window) root.classList.add('motion');

  function reveals() {
    if (!root.classList.contains('motion')) return;
    const targets = [];
    document.querySelectorAll('[data-reveal]').forEach((el) => targets.push(el));
    document.querySelectorAll('[data-reveal-group]').forEach((group) => {
      Array.from(group.children).forEach((child, i) => {
        child.style.setProperty('--i', String(i));
        targets.push(child);
      });
    });
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('in');
        observer.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -12% 0px' });
    targets.forEach((el) => observer.observe(el));
  }

  function demo() {
    const figure = document.getElementById('demo');
    if (!figure) return;
    const steps = Array.from(document.querySelectorAll('.step[data-go]'));
    const group = document.querySelector('.steps');
    const play = document.getElementById('demo-play');
    const playLabel = document.getElementById('demo-play-label');
    const LAST = steps.length;
    const HOLD = [0, 2600, 3600, 2600, 3200, 3600];
    let step = 1;
    let playing = !reduced.matches;
    let visible = false;
    let timer = 0;

    function show(n) {
      step = n;
      figure.dataset.step = String(n);
      group.style.setProperty('--hold', `${HOLD[n]}ms`);
      steps.forEach((button) => button.setAttribute('aria-pressed', String(Number(button.dataset.go) === n)));
    }

    function schedule() {
      window.clearTimeout(timer);
      if (!playing || !visible || document.hidden) return;
      timer = window.setTimeout(() => {
        show(step === LAST ? 1 : step + 1);
        schedule();
      }, HOLD[step]);
    }

    function setPlaying(value) {
      playing = value;
      group.classList.toggle('paused', !value);
      playLabel.textContent = value ? 'Pause' : 'Play';
      schedule();
    }

    steps.forEach((button) => button.addEventListener('click', () => {
      show(Number(button.dataset.go));
      setPlaying(false);
    }));
    play.addEventListener('click', () => setPlaying(!playing));
    document.addEventListener('visibilitychange', schedule);

    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        visible = entries[entries.length - 1].isIntersecting;
        schedule();
      }, { threshold: 0.25 }).observe(figure);
    } else {
      visible = true;
    }

    show(reduced.matches ? LAST : 1);
    setPlaying(playing);
  }

  function start() {
    reveals();
    demo();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
