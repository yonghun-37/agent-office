Fixed burst playback. The office, chat, and progress indicator now advance together. Normal streaming stays immediate, and reconnecting opens the current state without replaying history.

Verified both causes in Chromium. Ten events posted in **51 ms**, and a proxy burst buffered for **9.49 s** then delivered in **5 ms**, both showed station work, the air shower, OHT docking, the meeting, and the verdict reaction. Normal chat updates took **2–5 ms**, compared with **2–6 ms** on the previous build.

For the company installation, open `/?debug=timing` before sending a question, or run `python -m collector.diagnose` from `poc/`. The company-specific cause remains unverified. The filter and its `COLLECTOR_URL` were preserved. [Company troubleshooting guide](/home/yonghun/project/agent-office/poc/docs/COMPANY_GUIDE.md:391)

All **77 web unit tests**, **60 Python tests**, and the browser regression passed. TypeScript, the production build, and the Docker smoke test also passed. Changes are in the worktree without a commit. [Result report and 21 screenshots](/home/yonghun/project/agent-office/research/AA.result.md)