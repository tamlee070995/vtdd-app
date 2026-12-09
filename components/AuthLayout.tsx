import Image from "next/image";
import type { ReactNode } from "react";
import styles from "./Auth.module.css";

type AuthLayoutProps = {
  headingId: string;
  title: string;
  description?: string;
  heroTitle?: readonly [string, string];
  theme?: "staff" | "checkin" | "tool";
  children: ReactNode;
};

export function AuthArrow() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 12h15m-6-6 6 6-6 6" />
    </svg>
  );
}

export default function AuthLayout({ headingId, title, description, heroTitle = ["Quản trị", "vận hành"], theme, children }: AuthLayoutProps) {
  return (
    <main className={styles.page} data-auth-theme={theme}>
      <header className={styles.hero}>
        <div className={styles.grid} aria-hidden="true" />
        <svg className={styles.orbit} viewBox="0 0 600 600" fill="none" aria-hidden="true">
          <circle className={styles.orbitInner} cx="300" cy="300" r="120" strokeOpacity=".35" />
          <circle className={styles.orbitMiddle} cx="300" cy="300" r="200" strokeOpacity=".20" />
          <circle className={styles.orbitOuter} cx="300" cy="300" r="278" strokeOpacity=".30" />
          <g className={styles.goldOrbit}>
            <circle cx="300" cy="300" r="200" stroke="#ffd52a" strokeWidth="3" strokeDasharray="245 1012" strokeLinecap="round" />
            <circle cx="500" cy="300" r="6" fill="#fff1a2" />
          </g>
          <g className={styles.blueOrbit}>
            <circle className={styles.orbitTrack} cx="300" cy="300" r="278" strokeWidth="2" strokeDasharray="210 1537" strokeLinecap="round" />
            <circle className={styles.orbitPoint} cx="22" cy="300" r="5" />
          </g>
          <circle cx="300" cy="300" r="42" fill="#ffd52a" fillOpacity=".14" />
          <circle cx="300" cy="300" r="13" fill="#ffe76a" />
        </svg>
        <div className={styles.brand}>
          <span className={styles.logo}><Image src="/brand/vtdd-logo-v2.webp" alt="" width={48} height={48} /></span>
          <b>Viễn Thông Di Động</b>
        </div>
        <p className={styles.heroTitle}>{heroTitle[0]} <span>{heroTitle[1]}</span></p>
      </header>
      <section className={styles.panel} aria-labelledby={headingId}>
        <div className={styles.box}>
          <h1 id={headingId}>{title}</h1>
          {description && <p className={styles.subtitle}>{description}</p>}
          {children}
        </div>
      </section>
    </main>
  );
}
