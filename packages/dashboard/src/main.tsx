import ReactDOM from "react-dom/client";

import { createDashboardContent } from "./bootstrap.js";

const rootElement = document.querySelector("#app");

if (!rootElement) {
  throw new Error("Missing #app root element.");
}

ReactDOM.createRoot(rootElement).render(createDashboardContent(window.__MONQUE_DASHBOARD_CONFIG__));
