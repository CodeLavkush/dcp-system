import { useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import gsap from 'gsap';
import { prefersReducedMotion } from '../utils/animations.js';
import { lockBodyScroll } from '../utils/scrollLock.js';
import Header from './Header.jsx';
import Sidebar from './Sidebar.jsx';

export default function DashboardLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const contentRef = useRef(null);
  const location = useLocation();

  useEffect(() => {
    if (!sidebarOpen) return undefined;
    const unlock = lockBodyScroll();
    return unlock;
  }, [sidebarOpen]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    const handleChange = (event) => {
      if (event.matches) {
        setSidebarOpen(false);
      }
    };
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    const el = contentRef.current;
    if (!el || prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        el,
        { opacity: 0, y: 14 },
        {
          opacity: 1,
          y: 0,
          duration: 0.42,
          ease: 'power3.out',
          clearProps: 'transform',
        }
      );
    }, el);
    return () => ctx.revert();
  }, [location.pathname]);

  return (
    <div className="min-h-screen md:p-4 lg:p-5">
      <div className="dcp-shell mx-auto flex h-dvh w-full max-w-[1440px] min-w-0 overflow-hidden md:h-[calc(100dvh-2rem)] lg:h-[calc(100dvh-2.5rem)]">
        <Sidebar
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Header onToggleSidebar={() => setSidebarOpen((prev) => !prev)} />

          <main
            className={`min-h-0 min-w-0 flex-1 ${
              sidebarOpen
                ? 'overflow-hidden lg:overflow-y-auto'
                : 'overflow-y-auto'
            }`}
          >
            <div
              ref={contentRef}
              className="mx-auto w-full max-w-6xl space-y-5 px-3.5 py-4 sm:px-6 sm:py-6"
            >
              <Outlet />
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}
