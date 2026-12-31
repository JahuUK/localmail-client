import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { startServiceWorker } from "./lib/push";

createRoot(document.getElementById("root")!).render(<App />);

startServiceWorker();
