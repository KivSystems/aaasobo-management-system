"use client";

import React from "react";
import Link from "next/link";
import styles from "./Breadcrumb.module.scss";
import { useLanguage } from "@/contexts/LanguageContext";

type Label = string | { ja: string; en: string };

interface BreadcrumbProps {
  links: { href?: string; label: Label }[];
  className?: string;
}

const Breadcrumb: React.FC<BreadcrumbProps> = ({ links, className }) => {
  const { language } = useLanguage();
  const title = links.at(-1)?.label;
  const parent = links
    .slice(0, -1)
    .reverse()
    .find((link) => link.href);
  const label = (value: Label) =>
    typeof value === "string" ? value : value[language];

  return (
    <>
      <nav
        aria-label={language === "ja" ? "パンくずリスト" : "Breadcrumb"}
        className={`${styles.breadcrumb} ${className ? styles[className] : ""} ${styles[language]}`}
      >
        <ul className={styles.breadcrumb__list}>
          {links.map((link, index) => (
            <React.Fragment key={index}>
              {link.href ? (
                <li className={styles.breadcrumb__item}>
                  <Link href={link.href} passHref>
                    {typeof link.label === "string"
                      ? link.label
                      : link.label[language]}
                  </Link>
                </li>
              ) : (
                <li className={styles.breadcrumb__item}>
                  {" "}
                  {typeof link.label === "string"
                    ? link.label
                    : link.label[language]}
                </li>
              )}
              {index < links.length - 1 && (
                <li className={styles.breadcrumb__separator}>{" >> "}</li>
              )}
            </React.Fragment>
          ))}
        </ul>
      </nav>
      {title && (
        <header className={styles.mobile}>
          {parent?.href && (
            <Link href={parent.href} className={styles.mobileParent}>
              <span aria-hidden="true">‹</span>
              <span className={styles.mobileParentLabel}>
                {label(parent.label)}
              </span>
            </Link>
          )}
          <h1 className={styles.mobileTitle}>{label(title)}</h1>
        </header>
      )}
    </>
  );
};

export default Breadcrumb;
