import { createRouter, createWebHashHistory } from 'vue-router';
import Channels from '../views/Channels.vue';
import About from '../views/About.vue';

const routes = [
  { path: '/', name: 'channels', component: Channels },
  { path: '/about', name: 'about', component: About },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
});

export default router;
