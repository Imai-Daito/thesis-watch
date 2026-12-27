# Judge walkthrough

Target: one anonymous desktop or mobile session, under one minute.

1. Open the home page. Read the `DHI` card: fiscal Q2 2025, filed April 23, 2025. The chart compares Q2 2024 with Q2 2025 only. The next filing values are absent from the initial case API response.
2. Inspect the management excerpt about incentives. Click **Load example** if the sample rationale is not already in the form. It explicitly disagrees with the Q2 outlook shown in the excerpt and separates its price, order and incentive assumptions.
3. Keep `Homebuilding pre-tax margin change`, `At most ≤`, and `−3.0 pp`. Read the full inequality, the FY24 Q3 versus FY25 Q3 comparison, and the baseline change, then click **Lock this forecast**.
4. Confirm the attempt timestamp and fixed rationale. Click **Reveal next filing**.
5. The Q3 FY25 result is **Met**: baseline pre-tax margin **17.0124%**, current **13.8251%**, change **−3.1873 pp**, threshold **≤ −3.0 pp**, signed actual-minus-threshold gap **−0.1873 pp**. Open **Show the arithmetic**.
6. Compare the essentially flat net-order count with management’s explanation that a 4% lower average selling price drove the decline in order value. The filing also reports increased incentives as home-sales gross margin fell. The number met, while the saved reason that incentives would ease is contradicted. Open either linked SEC filing.
7. Click **Review my reasoning with AI**. The live model keeps the number mechanical, leaves numeric passage evidence empty because the excerpts report a different measure, and uses the flat-order and increased-incentive passages to assess the stated reason. If live AI is disabled, a recorded example is available only for the exact default thesis and is clearly labeled non-live.
8. Click **Write a revised thesis** and enter a revision note. The new attempt gets a new sequence number; attempt 1 remains in replay history.

The case is an instructional replay. The historical next filing is public in the repository, so the hidden-view interaction is a product demonstration rather than a secure forecasting experiment.
