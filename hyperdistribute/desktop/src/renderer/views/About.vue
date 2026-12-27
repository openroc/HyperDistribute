<!-- desktop/src/renderer/views/About.vue -->

<template>
  <div class="container-fluid p-4 about-page">
    <!-- Page header: the product, a short description and the version of
         this build. -->
    <header class="about-head">
      <div class="about-brand">
        <img :src="appIcon" alt="HyperDistribute" class="about-icon" width="46" height="46" />
        <div class="about-brand-text">
          <h2 class="about-title">HyperDistribute</h2>
          <p class="about-sub">
            {{ info.description || 'Peer-to-peer channels that are synchronized on this device' }}
          </p>
        </div>
      </div>
      <span class="about-badge">v{{ info.version || '—' }}</span>
    </header>

    <!-- The version of the application itself. -->
    <section class="about-card">
      <div class="about-card-title">
        <i class="bi bi-info-circle"></i>
        Version information
      </div>
      <div class="about-facts">
        <div class="about-fact">
          <span class="about-fact-label">Version</span>
          <span class="about-fact-value">{{ info.version || '—' }}</span>
        </div>
        <div class="about-fact">
          <span class="about-fact-label">License</span>
          <span class="about-fact-value">{{ info.license || '—' }}</span>
        </div>
        <div class="about-fact">
          <span class="about-fact-label">Author</span>
          <span class="about-fact-value">{{ info.author || '—' }}</span>
        </div>
      </div>
    </section>

    <!-- What changed with this release. -->
    <section class="about-card">
      <div class="about-card-title">
        <i class="bi bi-stars"></i>
        What is new in v{{ info.version || '—' }}
      </div>
      <ul class="about-list">
        <li>The window is a fixed frame: the navigation bar stays where it is, only the content scrolls.</li>
        <li>The vertical scrollbar of the content area is hidden - a thin indicator appears while the page is scrolled.</li>
        <li>The channels are grouped by role and every channel can carry a short description.</li>
        <li>A running channel reports the number of peers that are connected to it.</li>
      </ul>
    </section>

    <!-- The runtime the application is built on. -->
    <section class="about-card">
      <div class="about-card-title">
        <i class="bi bi-cpu"></i>
        Runtime
      </div>
      <div class="about-facts">
        <div class="about-fact">
          <span class="about-fact-label">Electron</span>
          <span class="about-fact-value">{{ info.electron || '—' }}</span>
        </div>
        <div class="about-fact">
          <span class="about-fact-label">Chromium</span>
          <span class="about-fact-value">{{ info.chrome || '—' }}</span>
        </div>
        <div class="about-fact">
          <span class="about-fact-label">Node.js</span>
          <span class="about-fact-value">{{ info.node || '—' }}</span>
        </div>
        <div class="about-fact">
          <span class="about-fact-label">Platform</span>
          <span class="about-fact-value">{{ info.platform || '—' }}</span>
        </div>
        <div class="about-fact">
          <span class="about-fact-label">Architecture</span>
          <span class="about-fact-value">{{ info.arch || '—' }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive } from 'vue';
import appIcon from '../assets/icon.png';
import { api, type AppVersionInfo } from '../lib/api';

// The version of this build is read from the main process - it is the version
// of the running application, not a number that is written into the bundle.
const info = reactive<AppVersionInfo>({
  version: '',
  description: '',
  license: '',
  author: '',
  electron: '',
  chrome: '',
  node: '',
  platform: '',
  arch: '',
});

onMounted(async () => {
  try {
    const data = await api.app.version();
    Object.assign(info, data);
  } catch (err) {
    console.error('[about] Could not read the version information:', err);
  }
});
</script>

<style scoped>
/* The page uses the same surfaces as the channel overview: a translucent
   white background and a thin border, so it fits to the dark theme. */
.about-page {
  padding-top: 0.8rem;
  padding-bottom: 0.8rem;
}

.min-w-0 {
  min-width: 0;
}

.about-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 0.85rem;
}

.about-brand {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
}

.about-brand-text {
  min-width: 0;
}

.about-icon {
  flex: 0 0 auto;
  border-radius: 10px;
}

.about-title {
  font-size: 1.55rem;
  font-weight: 600;
  margin: 0;
  letter-spacing: -0.01em;
}

.about-sub {
  color: var(--bs-secondary-color);
  font-size: 0.85rem;
  margin: 0.15rem 0 0;
}

.about-badge {
  flex: 0 0 auto;
  font-size: 0.95rem;
  font-weight: 600;
  padding: 0.35rem 0.75rem;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--bs-border-color-translucent);
}

.about-card {
  padding: 0.85rem 1rem;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--bs-border-color-translucent);
  margin-bottom: 0.85rem;
}

.about-card-title {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.95rem;
  font-weight: 600;
  margin-bottom: 0.7rem;
}

.about-facts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 0.7rem;
}

.about-fact {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}

.about-fact-label {
  font-size: 0.68rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--bs-secondary-color);
}

.about-fact-value {
  font-size: 0.95rem;
  font-weight: 500;
  word-break: break-all;
}

.about-list {
  margin: 0;
  padding-left: 1.1rem;
  color: var(--bs-secondary-color);
  font-size: 0.87rem;
}

.about-list li {
  margin-bottom: 0.3rem;
}

.about-list li:last-child {
  margin-bottom: 0;
}
</style>
