<!-- desktop/src/renderer/views/Settings.vue -->
<!--
  The settings of the application.

  Right now the page holds the language of the user interface. The language
  is kept in the local storage of the renderer, so it is still there after a
  restart.
-->
<template>
  <div class="container-fluid p-4 settings-page">
    <header class="settings-head">
      <div class="settings-head-text">
        <h2 class="settings-title">{{ t('settings.title') }}</h2>
        <p class="settings-sub">{{ t('settings.subtitle') }}</p>
      </div>
    </header>

    <section class="settings-card">
      <div class="settings-card-title">
        <i class="bi bi-translate"></i>
        {{ t('settings.language.title') }}
      </div>
      <p class="text-muted small mb-3">{{ t('settings.language.description') }}</p>

      <div class="settings-languages">
        <button
          v-for="option in availableLocales"
          :key="option.value"
          type="button"
          class="btn settings-language"
          :class="option.value === locale ? 'btn-primary' : 'btn-outline-light'"
          :aria-pressed="option.value === locale"
          @click="setLocale(option.value)"
        >
          <i class="bi" :class="option.value === locale ? 'bi-check-circle-fill' : 'bi-circle'"></i>
          <span class="settings-language-name">{{ option.label }}</span>
          <span v-if="option.value === locale" class="settings-language-current">
            {{ t('settings.language.current', { name: option.label }) }}
          </span>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from '../lib/i18n';

defineOptions({ name: 'Settings' });

// The language of the interface. `locale` is reactive, so the page follows
// the change of the language at once.
const { t, locale, setLocale, availableLocales } = useI18n();
</script>

<style scoped>
/* The page uses the same surfaces as the channel overview: a translucent
   white background and a thin border, so it fits to the dark theme. */
.settings-page {
  padding-top: 0.8rem;
  padding-bottom: 0.8rem;
}

.settings-head {
  margin-bottom: 0.85rem;
}

.settings-title {
  font-size: 1.55rem;
  font-weight: 600;
  margin: 0;
  letter-spacing: -0.01em;
}

.settings-sub {
  color: var(--bs-secondary-color);
  font-size: 0.85rem;
  margin: 0.15rem 0 0;
}

.settings-card {
  padding: 0.85rem 1rem;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid var(--bs-border-color-translucent);
  margin-bottom: 0.85rem;
}

.settings-card-title {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.95rem;
  font-weight: 600;
  margin-bottom: 0.7rem;
}

.settings-languages {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  max-width: 32rem;
}

.settings-language {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  border-radius: 10px;
  padding: 0.6rem 0.9rem;
  text-align: left;
}

.settings-language-name {
  font-weight: 500;
}

.settings-language-current {
  margin-left: auto;
  font-size: 0.78rem;
  opacity: 0.85;
}
</style>
