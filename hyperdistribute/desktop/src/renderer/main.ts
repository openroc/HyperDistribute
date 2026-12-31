import { createApp } from 'vue';
import { createPinia } from 'pinia';

// Bootstrap is bundled locally (no CDN): the packaged app must work without
// an internet connection.
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap-icons/font/bootstrap-icons.css';
// The colors of the interface. It is imported after the Bootstrap stylesheet,
// so it can reduce the palette of the framework to the one of the app.
import './styles/theme.css';
// Registers the Bootstrap components and their data-api (data-bs-toggle,
// data-bs-dismiss, ...).
import 'bootstrap';

import App from './App.vue';
import router from './router';

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount('#app');
