"use client";

import type { ReactNode } from "react";
import { TopBar } from "../../../components/layout/TopBar";
import { Block } from "../../../components/ui/Block";
import { findKit } from "../../kits/catalog";
import { KitDetail } from "../../kits/components/KitDetail";
import { HomeView } from "../../home/components/HomeView";
import { useStage } from "../use-stage";
import styles from "./Stage.module.scss";

export function Stage({ children }: { children: ReactNode }) {
  const { view, isMissing, homeRef, detailRef, layerRef, onClick } = useStage();
  const { language, slug, hasHome } = view;

  if (isMissing)
    return (
      <>
        <TopBar language={language} slug={null} />
        {children}
      </>
    );

  const kit = slug ? findKit(slug) : undefined;
  return (
    <Block onClick={onClick}>
      <TopBar language={language} slug={slug} />
      {hasHome && (
        <Block as="main" ref={homeRef} hidden={slug !== null}>
          <HomeView language={language} />
        </Block>
      )}
      <Block as="main" ref={detailRef} className={styles.detail} data-ground="cream" hidden={!kit}>
        {kit && <KitDetail key={kit.slug} kit={kit} language={language} />}
      </Block>
      <Block className={styles.layer} ref={layerRef} aria-hidden="true" />
      {children}
    </Block>
  );
}
