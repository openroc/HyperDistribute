import { createRouter, createWebHashHistory } from 'vue-router';
import Channels from '../views/Channels.vue';
import About from '../views/About.vue';
import Settings from '../views/Settings.vue';

const routes = [
  { path: '/', name: 'channels', component: Channels },
  { path: '/about', name: 'about', component: About },
  { path: '/settings', name: 'settings', component: Settings },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

export default router;
