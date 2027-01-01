import React, { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { apiBase as homepageApiBase } from '../services/apiBase.js';
import '../styles/original-home.css';

gsap.registerPlugin(ScrollTrigger);

const homepagePerformanceStyles = `
  @media (min-width: 680px) {
    [data-glamour-desktop-single-line] {
      display: flex !important;
      align-items: baseline;
      justify-content: center;
      flex-wrap: nowrap;
      gap: .2em;
      max-width: 100%;
      white-space: nowrap;
      font-size: clamp(2.5rem, 6vw, 6rem) !important;
    }
    [data-glamour-desktop-single-line] > div:first-child {
      display: inline-block !important;
      flex: 0 0 auto;
    }
    [data-glamour-desktop-single-line] > span.italic {
      flex: 0 0 auto;
    }
  }
  @media (max-width: 480px) {
    [data-glamour-desktop-single-line] {
      font-size: clamp(2rem, 9vw, 2.5rem) !important;
    }
  }
`;

const orderingLabels = new Set([
  'order now',
  'order online',
  'add to order',
  'explore menu',
  'view menu',
]);

const navigationOnlyStyles = `
  html, body { height: 100% !important; min-height: 0 !important; overflow: hidden !important; background: transparent !important; }
  html { scrollbar-gutter: stable !important; }
  body > main { height: 100% !important; min-height: 0 !important; background: transparent !important; }
  body > main > :not(header) { display: none !important; }
  body > main > header { padding: 8px 0 !important; background: transparent !important; border: 0 !important; box-shadow: none !important; }
  header > div > a img { width: auto !important; height: 64px !important; transform: none !important; scale: 1 !important; }
  header nav ul { gap: clamp(16px, 2vw, 28px) !important; }
  header nav ul a, header > div > div.fixed ul a {
    position: relative !important;
    display: inline-block !important;
    padding: 6px 0 !important;
    color: rgba(248, 240, 229, .9) !important;
    text-decoration: none !important;
    transition: color .22s ease !important;
  }
  header nav ul a::after, header > div > div.fixed ul a::after {
    position: absolute;
    right: 0;
    bottom: 1px;
    left: 0;
    height: 1px;
    content: '';
    background: #d7bc7c;
    transform: scaleX(0);
    transform-origin: center;
    transition: transform .24s ease;
  }
  header nav ul a:hover, header > div > div.fixed ul a:hover,
  header nav ul a:focus-visible, header > div > div.fixed ul a:focus-visible,
  header nav ul a[data-glamour-contact-link][aria-current="page"],
  header > div > div.fixed ul a[data-glamour-contact-link][aria-current="page"] {
    color: #e0c47e !important;
  }
  header nav ul a:hover::after, header > div > div.fixed ul a:hover::after,
  header nav ul a:focus-visible::after, header > div > div.fixed ul a:focus-visible::after,
  header nav ul a[data-glamour-contact-link][aria-current="page"]::after,
  header > div > div.fixed ul a[data-glamour-contact-link][aria-current="page"]::after {
    transform: scaleX(1);
  }
  header > div > div[class*="md:block"] > button {
    min-height: 40px !important;
    padding: 10px 18px !important;
    color: #f8f0e5 !important;
    border-radius: 999px !important;
    background-color: rgba(255, 255, 255, .025) !important;
    font-size: 11px !important;
    line-height: 1 !important;
    letter-spacing: .13em !important;
    box-shadow: inset 0 1px rgba(255, 255, 255, .12), 0 2px 6px rgba(30, 20, 15, .12);
    transition: transform .2s ease, background-color .24s ease, box-shadow .24s ease !important;
  }
  header > div > div[class*="md:block"] > button > div:first-of-type {
    background-color: rgba(215, 188, 124, .18) !important;
  }
  header > div > div[class*="md:block"] > button > div:last-of-type {
    border-color: rgba(215, 188, 124, .72) !important;
  }
  header > div > div[class*="md:block"] > button:hover {
    transform: translateY(-1px);
    background-color: rgba(215, 188, 124, .08) !important;
    box-shadow: inset 0 1px rgba(255, 255, 255, .16), 0 4px 10px rgba(30, 20, 15, .16);
  }
  header > div > div[class*="md:block"] > button:active { transform: scale(.98); }
  header a:focus-visible, header button:focus-visible { outline: 2px solid #e0c47e !important; outline-offset: 3px; }
  @media (max-width: 767px) {
    body > main > header { padding: 8px 0 !important; }
    header > div > a img { height: 50px !important; }
  }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { scroll-behavior: auto !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
  }
`;

export default function OriginalHomepage({ navigationOnly = false }) {
  const frameRef = useRef(null);
  const shellRef = useRef(null);
  const clickHandlerRef = useRef(null);
  const navObserverRef = useRef(null);
  const featuredScrollTriggersRef = useRef(new Map());
  const featuredScrollCleanupRef = useRef(null);
  const featuredCardCleanupsRef = useRef(new Map());
  const featuredMutationObserverRef = useRef(null);
  const featuredGridRef = useRef(null);
  const mobileMenuTimerRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const section = new URLSearchParams(location.search).get('section');

  const attachOrderingNavigation = useCallback(() => {
    const document = frameRef.current?.contentDocument;
    if (!document) return;
    const hydrationSentinel = document.querySelector('main > footer');
    const isHydrated = hydrationSentinel && Object.keys(hydrationSentinel)
      .some((key) => key.startsWith('__reactProps$'));
    if (!isHydrated) {
      document.defaultView?.requestAnimationFrame(() => {
        if (frameRef.current?.contentDocument === document) attachOrderingNavigation();
      });
      return;
    }
    if (!document.querySelector('[data-glamour-home-performance-style]')) {
      const style = document.createElement('style');
      style.dataset.glamourHomePerformanceStyle = 'true';
      style.textContent = homepagePerformanceStyles;
      document.head.append(style);
    }
    const desktopSingleLineHeading = [...document.querySelectorAll('h2')].find((heading) =>
      heading.textContent.includes('Ready for a') && heading.textContent.includes('Cup of Magic?'));
    if (desktopSingleLineHeading) desktopSingleLineHeading.dataset.glamourDesktopSingleLine = 'true';
    navObserverRef.current?.disconnect();
    featuredMutationObserverRef.current?.disconnect();
    featuredScrollTriggersRef.current.forEach((trigger) => trigger.kill());
    featuredScrollTriggersRef.current.clear();
    featuredScrollCleanupRef.current?.();
    featuredScrollCleanupRef.current = null;
    featuredCardCleanupsRef.current.forEach((cleanup, card) => {
      cleanup();
      gsap.killTweensOf([card, card.querySelector('img')].filter(Boolean));
    });
    featuredCardCleanupsRef.current.clear();
    featuredGridRef.current = null;
    if (navigationOnly && !document.querySelector('[data-glamour-nav-only-style]')) {
      const style = document.createElement('style');
      style.dataset.glamourNavOnlyStyle = 'true';
      style.textContent = navigationOnlyStyles;
      document.head.append(style);
    }
    const ensureFeaturedAnimations = () => {
      if (navigationOnly) return;
      const grid = document.querySelector('#featured-products-grid');
      if (!grid || featuredGridRef.current === grid) return;
      featuredMutationObserverRef.current?.disconnect();
      featuredScrollTriggersRef.current.forEach((trigger) => trigger.kill());
      featuredScrollTriggersRef.current.clear();
      featuredScrollCleanupRef.current?.();
      featuredScrollCleanupRef.current = null;
      featuredCardCleanupsRef.current.forEach((cleanup, card) => {
        cleanup();
        gsap.killTweensOf([card, card.querySelector('img')].filter(Boolean));
      });
      featuredCardCleanupsRef.current.clear();
      featuredGridRef.current = grid;
      const frameWindow = document.defaultView;
      const frameRoot = document.documentElement;
      ScrollTrigger.scrollerProxy(frameRoot, {
        scrollTop(value) {
          if (arguments.length) frameWindow.scrollTo(frameWindow.scrollX, value);
          return frameWindow.scrollY;
        },
        scrollLeft(value) {
          if (arguments.length) frameWindow.scrollTo(value, frameWindow.scrollY);
          return frameWindow.scrollX;
        },
        scrollHeight: () => frameRoot.scrollHeight,
        scrollWidth: () => frameRoot.scrollWidth,
        clientHeight: () => frameWindow.innerHeight,
        clientWidth: () => frameWindow.innerWidth,
        getBoundingClientRect: () => ({
          top: 0,
          left: 0,
          width: frameWindow.innerWidth,
          height: frameWindow.innerHeight,
        }),
      });
      const reduceMotion = frameWindow.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const finePointer = frameWindow.matchMedia('(hover: hover) and (pointer: fine)').matches;
      const animateCard = (card, filtered = false) => {
        const index = [...grid.children].filter((item) => !item.hidden).indexOf(card);
        const image = card.querySelector('.featured-product-media img');
        card.dataset.featuredScrollRevealed = 'true';
        gsap.fromTo(card, {
          autoAlpha: 0,
          y: filtered ? 10 : 22,
          rotateX: filtered ? 2 : 5,
          transformOrigin: '50% 80%',
        }, {
          autoAlpha: 1,
          y: 0,
          rotateX: 0,
          duration: filtered ? 0.34 : 0.66,
          delay: filtered ? 0 : Math.max(0, index) * 0.06,
          ease: 'power3.out',
          clearProps: 'opacity,visibility,transform',
          overwrite: 'auto',
        });
        if (image) {
          gsap.fromTo(image, { scale: 1.07 }, {
            scale: 1,
            duration: filtered ? 0.42 : 0.84,
            ease: 'power2.out',
            clearProps: 'transform',
            overwrite: 'auto',
          });
        }
      };
      const refreshVisibleTriggers = () => {
        const cards = [...grid.querySelectorAll('.featured-product-card:not([data-featured-clone])')];
        featuredScrollTriggersRef.current.forEach((trigger, card) => {
          if (!card.isConnected || card.hidden || card.dataset.featuredScrollRevealed === 'true') {
            trigger.kill();
            featuredScrollTriggersRef.current.delete(card);
          }
        });
        if (!reduceMotion) {
          cards.forEach((card) => {
            if (card.hidden || card.dataset.featuredScrollRevealed === 'true' ||
              featuredScrollTriggersRef.current.has(card)) return;
            const trigger = ScrollTrigger.create({
              trigger: card,
              scroller: frameRoot,
              start: 'top 88%',
              once: true,
              onEnter: () => {
                if (card.isConnected && !card.hidden) animateCard(card);
              },
            });
            featuredScrollTriggersRef.current.set(card, trigger);
          });
        }
        frameWindow.requestAnimationFrame(() => {
          featuredScrollTriggersRef.current.forEach((trigger) => {
            trigger.refresh();
            trigger.update();
          });
        });
      };
      const enhanceCards = () => {
        grid.querySelectorAll('.featured-product-card:not([data-featured-clone]):not([data-featured-motion-ready])').forEach((card) => {
          card.dataset.featuredMotionReady = 'true';
          if (finePointer && !reduceMotion) {
            const onPointerMove = (event) => {
              const bounds = card.getBoundingClientRect();
              const horizontal = (event.clientX - bounds.left) / bounds.width - 0.5;
              const vertical = (event.clientY - bounds.top) / bounds.height - 0.5;
              gsap.to(card, {
                '--featured-tilt-x': `${vertical * -4}deg`,
                '--featured-tilt-y': `${horizontal * 5}deg`,
                duration: 0.24,
                ease: 'power2.out',
                overwrite: 'auto',
              });
            };
            const onPointerLeave = () => gsap.to(card, {
              '--featured-tilt-x': '0deg',
              '--featured-tilt-y': '0deg',
              duration: 0.38,
              ease: 'power2.out',
              overwrite: 'auto',
            });
            card.addEventListener('pointermove', onPointerMove, { passive: true });
            card.addEventListener('pointerleave', onPointerLeave);
            featuredCardCleanupsRef.current.set(card, () => {
              card.removeEventListener('pointermove', onPointerMove);
              card.removeEventListener('pointerleave', onPointerLeave);
            });
          }
        });
        featuredCardCleanupsRef.current.forEach((cleanup, card) => {
          if (grid.contains(card)) return;
          cleanup();
          featuredCardCleanupsRef.current.delete(card);
        });
        refreshVisibleTriggers();
      };
      const cardsObserver = new MutationObserver((records) => {
        enhanceCards();
        if (reduceMotion) return;
        const filterChanged = records.some((record) =>
          record.type === 'attributes' && record.attributeName === 'data-featured-filter-update');
        if (filterChanged) {
          const visibleCards = [...grid.querySelectorAll('.featured-product-card[data-featured-scroll-revealed="true"]')]
            .filter((card) => {
              if (card.hidden) return false;
              const bounds = card.getBoundingClientRect();
              return bounds.right > 0 && bounds.left < frameWindow.innerWidth &&
                bounds.bottom > 0 && bounds.top < frameWindow.innerHeight;
            });
          if (visibleCards.length) {
            gsap.fromTo(visibleCards, { autoAlpha: 0.78, y: 8 }, {
              autoAlpha: 1,
              y: 0,
              duration: 0.34,
              stagger: 0.035,
              ease: 'power2.out',
              clearProps: 'opacity,visibility,transform',
              overwrite: 'auto',
            });
          }
        }
        records.forEach((record) => {
          if (filterChanged || record.type !== 'attributes' || record.attributeName !== 'hidden' ||
            record.target.hidden || !record.target.matches('.featured-product-card:not([data-featured-clone])[data-featured-motion-ready="true"]')) return;
          if (record.target.dataset.featuredScrollRevealed === 'true') animateCard(record.target, true);
        });
      });
      cardsObserver.observe(grid, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'data-featured-filter-update'],
      });
      featuredMutationObserverRef.current = cardsObserver;
      enhanceCards();
      const updateScrollTriggers = () => {
        featuredScrollTriggersRef.current.forEach((trigger) => trigger.update());
      };
      frameWindow.addEventListener('scroll', updateScrollTriggers, { passive: true });
      featuredScrollCleanupRef.current = () => {
        frameWindow.removeEventListener('scroll', updateScrollTriggers);
        ScrollTrigger.scrollerProxy(frameRoot, null);
      };
    };
    const ensureContactLinks = () => {
      document.querySelectorAll('header nav ul, header > div > div.fixed ul').forEach((list) => {
        let contactLink = list.querySelector('[data-glamour-contact-link]');
        if (!contactLink) {
          const aboutLink = [...list.querySelectorAll('a')].find((link) => link.textContent.trim().toLowerCase() === 'about');
          if (!aboutLink) return;
          const item = aboutLink.parentElement.cloneNode(true);
          contactLink = item.querySelector('a');
          contactLink.href = '/contact';
          contactLink.textContent = 'Contact';
          contactLink.dataset.glamourContactLink = 'true';
          list.append(item);
        }
        if (navigationOnly) {
          contactLink.classList.remove('text-cream-muted', 'text-cream');
          contactLink.classList.add('text-gold');
          contactLink.setAttribute('aria-current', 'page');
        } else contactLink.removeAttribute('aria-current');
      });
      ensureFeaturedAnimations();
    };
    ensureContactLinks();
    const handleClick = (event) => {
      const control = event.target?.closest?.('button, a, [role="button"]');
      if (!control) return;
      const label = (control.getAttribute('aria-label') || control.textContent || '')
        .replace(/\s+/g, ' ').trim().toLowerCase();
      if (control.matches('[data-glamour-contact-link]')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        navigate('/contact');
        return;
      }
      if (control.matches('[data-featured-view-all]')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        navigate('/order');
        return;
      }
      if (control.matches('[data-featured-add]')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const productId = control.getAttribute('data-featured-add');
        const addQuantity = Number(control.getAttribute('data-featured-add-quantity') || 1);
        const status = document.querySelector('#featured-menu-status');
        try {
          if (!Number.isInteger(addQuantity) || addQuantity < 1 || addQuantity > 20) {
            throw new Error('Choose a quantity from 1 to 20.');
          }
          const stored = window.localStorage.getItem('glamour-cafe-cart-v1');
          const parsed = stored ? JSON.parse(stored) : {};
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Your saved cart could not be read.');
          const cart = Object.fromEntries(Object.entries(parsed).filter(([, quantity]) => Number.isInteger(quantity) && quantity > 0 && quantity <= 20));
          const quantity = cart[productId] || 0;
          if (quantity + addQuantity > 20) {
            if (status) status.textContent = 'You can add up to 20 of each menu item.';
            return;
          }
          cart[productId] = quantity + addQuantity;
          window.localStorage.setItem('glamour-cafe-cart-v1', JSON.stringify(cart));
          navigate('/order');
        } catch (error) {
          if (status) status.textContent = error.message || 'Your cart could not be updated on this device.';
        }
        return;
      }
      if (navigationOnly && control.matches('header a[href^="#"]')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const target = control.getAttribute('href').slice(1);
        navigate(target === 'home' ? '/' : `/?section=${encodeURIComponent(target)}`);
        return;
      }
      if (navigationOnly && control.tagName === 'BUTTON' && control.classList.contains('md:hidden')) {
        window.requestAnimationFrame(() => {
          if (mobileMenuTimerRef.current !== null) window.clearTimeout(mobileMenuTimerRef.current);
          const menuOpen = document.querySelector('header > div > div.fixed')?.classList.contains('opacity-100');
          if (menuOpen) {
            shellRef.current?.classList.add('original-home-mobile-menu-open');
            return;
          }
          const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500;
          mobileMenuTimerRef.current = window.setTimeout(() => {
            shellRef.current?.classList.remove('original-home-mobile-menu-open');
            mobileMenuTimerRef.current = null;
          }, delay);
        });
        return;
      }
      if (!orderingLabels.has(label)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      navigate('/order');
    };
    if (clickHandlerRef.current) document.removeEventListener('click', clickHandlerRef.current, true);
    document.addEventListener('click', handleClick, true);
    clickHandlerRef.current = handleClick;
    const observer = new MutationObserver(ensureContactLinks);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    navObserverRef.current = observer;
    if (['about', 'menu', 'gallery'].includes(section)) {
      document.querySelector(`header nav a[href="#${section}"]`)?.click();
    }
  }, [navigate, navigationOnly, section]);

  useEffect(() => {
    if (!navigationOnly) return undefined;
    const updateScrollState = () => {
      shellRef.current?.classList.toggle('original-home-nav-scrolled', window.scrollY > 8);
    };
    updateScrollState();
    window.addEventListener('scroll', updateScrollState, { passive: true });
    return () => window.removeEventListener('scroll', updateScrollState);
  }, [navigationOnly]);

  useEffect(() => () => {
    const document = frameRef.current?.contentDocument;
    navObserverRef.current?.disconnect();
    featuredMutationObserverRef.current?.disconnect();
    featuredScrollTriggersRef.current.forEach((trigger) => trigger.kill());
    featuredScrollTriggersRef.current.clear();
    featuredScrollCleanupRef.current?.();
    featuredScrollCleanupRef.current = null;
    featuredCardCleanupsRef.current.forEach((cleanup, card) => {
      cleanup();
      gsap.killTweensOf([card, card.querySelector('img')].filter(Boolean));
    });
    featuredCardCleanupsRef.current.clear();
    featuredGridRef.current = null;
    if (mobileMenuTimerRef.current !== null) window.clearTimeout(mobileMenuTimerRef.current);
    if (document && clickHandlerRef.current) document.removeEventListener('click', clickHandlerRef.current, true);
  }, []);

  return <main ref={shellRef} className={`original-home-shell${navigationOnly ? ' original-home-nav-only' : ''}`}>
    <iframe
      ref={frameRef}
      className="original-home-frame"
      src={`/original-home.html?apiBase=${encodeURIComponent(homepageApiBase)}`}
      title={navigationOnly ? 'Glamour Cafe primary navigation' : 'Original Glamour Cafe 3D homepage'}
      onLoad={attachOrderingNavigation}
      allow="autoplay; fullscreen"
    />
  </main>;
}
