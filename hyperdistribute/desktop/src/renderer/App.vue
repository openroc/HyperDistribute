<template>
  <div id="app" class="app-shell bg-dark text-light">
    <nav class="navbar navbar-expand-lg navbar-dark app-navbar" style="-webkit-app-region: drag">
      <div class="container-fluid">
        <a class="navbar-brand d-flex align-items-center gap-2" href="#">
          <img :src="appIcon" alt="HyperDistribute" class="brand-icon" width="26" height="26" />
          HyperDistribute
        </a>
        <div class="navbar-nav ms-auto d-flex flex-row align-items-center" style="-webkit-app-region: no-drag">
          <router-link class="nav-link me-3" to="/">{{ t('app.nav.channels') }}</router-link>
          <router-link class="nav-link me-3" to="/about">{{ t('app.nav.about') }}</router-link>
          <router-link class="nav-link me-3" to="/settings">{{ t('app.nav.settings') }}</router-link>
          <button class="btn btn-link p-1" @click="minimizeWindow" :title="t('app.window.minimize')">
            <i class="bi bi-dash"></i>
          </button>
          <button class="btn btn-link p-1" @click="maximizeWindow" :title="t('app.window.maximize')">
            <i class="bi bi-square"></i>
          </button>
          <button class="btn btn-link p-1" @click="closeWindow" :title="t('app.window.close')">
            <i class="bi bi-x-lg"></i>
          </button>
        </div>
      </div>
    </nav>
    <!-- The window is a fixed frame: the navbar stays where it is and only
         the content below it scrolls. -->
    <main class="app-main" ref="mainEl" @scroll="handleScroll">
      <router-view />
    </main>
    <!-- The native scrollbar of the content area is hidden. This thin
         indicator takes its place: it appears while the page is scrolled and
         fades away when the scrolling stops. -->
    <div
      class="app-scrollbar"
      :class="{ 'is-visible': scrollVisible }"
      :style="scrollbarStyle"
      aria-hidden="true"
    ></div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import appIcon from './assets/icon.png';
import { useI18n } from './lib/i18n';

const { t } = useI18n();

const mainEl = ref<HTMLElement | null>(null);
const scrollVisible = ref(false);
const thumbTop = ref(0);
const thumbHeight = ref(0);
let hideTimer: number | undefined;

/* The size and the position of the indicator follow the scroll state of the
   content area. */
function updateThumb() {
  const el = mainEl.value;
  if (!el) return;
  const max = el.scrollHeight - el.clientHeight;
  if (max <= 1) {
    thumbHeight.value = 0;
    thumbTop.value = 0;
    return;
  }
  const height = Math.max(28, Math.round(el.clientHeight * (el.clientHeight / el.scrollHeight)));
  thumbHeight.value = height;
  thumbTop.value = Math.round((el.scrollTop / max) * (el.clientHeight - height));
}

let lastScrollTop = 0;

function handleScroll() {
  const el = mainEl.value;
  const top = el ? el.scrollTop : 0;
  const moved = Math.abs(top - lastScrollTop) > 0.5;
  lastScrollTop = top;
  updateThumb();
  /* A scroll event without a movement (the content grows and the browser
     recalculates the position) must not show the indicator. */
  if (!moved) return;
  scrollVisible.value = true;
  if (hideTimer !== undefined) window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    scrollVisible.value = false;
  }, 800);
}

const scrollbarStyle = computed(() => {
  const el = mainEl.value;
  const base = el ? el.offsetTop : 0;
  return {
    top: base + thumbTop.value + 2 + 'px',
    height: thumbHeight.value + 'px',
  };
});

let resizeObserver: ResizeObserver | undefined;
let contentObserver: MutationObserver | undefined;
let observedContent: Element | null = null;

/* The routed view is rendered after the shell, so the element with the
   content is looked up again whenever it changes. */
function watchContent() {
  const el = mainEl.value;
  if (!el || !resizeObserver) return;
  const content = el.firstElementChild;
  if (content === observedContent) return;
  if (observedContent) resizeObserver.unobserve(observedContent);
  observedContent = content;
  if (content) resizeObserver.observe(content);
}

onMounted(() => {
  const el = mainEl.value;
  if (!el) return;
  /* The content can grow (the channels arrive from the backend, a
     description gets longer), so the indicator is kept in sync with the new
     height - even when the page was not scrolled yet. */
  resizeObserver = new ResizeObserver(() => {
    watchContent();
    updateThumb();
  });
  resizeObserver.observe(el);
  contentObserver = new MutationObserver(() => {
    watchContent();
    updateThumb();
  });
  contentObserver.observe(el, { childList: true });
  watchContent();
  window.addEventListener('resize', updateThumb);
  updateThumb();
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  contentObserver?.disconnect();
  window.removeEventListener('resize', updateThumb);
  if (hideTimer !== undefined) window.clearTimeout(hideTimer);
});

function minimizeWindow() {
  (window as any).electron?.window?.minimize();
}
function maximizeWindow() {
  (window as any).electron?.window?.maximize();
}
function closeWindow() {
  (window as any).electron?.window?.close();
}
</script>


<style scoped>
/* The window is a fixed frame.
   The shell fills the viewport, the navbar is a fixed row on top and the
   routed view scrolls inside its own box - so the navbar can never be
   scrolled out of view, no matter how long the page becomes. */
.app-shell {
  position: relative;
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.app-navbar {
  flex: 0 0 auto;
}

/* The entry of the page that is open is a little brighter - it shows where
   the navigation leads. The color is the accent of the app, the rest of the
   bar stays neutral. */
.app-navbar .nav-link.router-link-active {
  color: var(--hd-accent);
  font-weight: 600;
}

.app-main {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  /* The native scrollbar is hidden - the indicator below replaces it. */
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.app-main::-webkit-scrollbar {
  width: 0;
  height: 0;
}

/* The indicator: a thin bar without a border on the right edge of the content
   area. It stays invisible until the page is scrolled. */
.app-scrollbar {
  position: absolute;
  right: 3px;
  width: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.24);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.25s ease;
  z-index: 5;
}

.app-scrollbar.is-visible {
  opacity: 1;
}
</style>
