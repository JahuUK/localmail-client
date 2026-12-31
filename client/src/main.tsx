import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { startIosSupport } from "./lib/ios";
import { startServiceWorker } from "./lib/push";

startIosSupport();
createRoot(document.getElementById("root")!).render(<App />);

startServiceWorker();
