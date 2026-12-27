<template>
  <div id="app" class="min-vh-100 bg-dark text-light">
    <nav class="navbar navbar-expand-lg navbar-dark bg-primary" style="-webkit-app-region: drag">
      <div class="container-fluid">
        <a class="navbar-brand d-flex align-items-center gap-2" href="#">
          <img :src="appIcon" alt="HyperDistribute" class="brand-icon" width="26" height="26" />
          HyperDistribute
        </a>
        <div class="navbar-nav ms-auto d-flex flex-row align-items-center" style="-webkit-app-region: no-drag">
          <router-link class="nav-link me-3" to="/">Channels</router-link>
          <button class="btn btn-link text-white p-1" @click="minimizeWindow" title="Minimize">
            <i class="bi bi-dash"></i>
          </button>
          <button class="btn btn-link text-white p-1" @click="maximizeWindow" title="Maximize">
            <i class="bi bi-square"></i>
          </button>
          <button class="btn btn-link text-white p-1" @click="closeWindow" title="Close">
            <i class="bi bi-x-lg"></i>
          </button>
        </div>
      </div>
    </nav>
    <router-view />
  </div>
</template>

<script setup lang="ts">
import appIcon from './assets/icon.png';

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
