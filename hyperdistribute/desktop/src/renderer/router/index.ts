import { createRouter, createWebHashHistory } from 'vue-router';
import Channels from '../views/Channels.vue';

const routes = [
  { path: '/', name: 'channels', component: Channels },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

export default router;
