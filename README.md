# Manufacturing Audit Dashboard

A public, generic starter template for tracking manufacturing audit requirements. The included questions are fictional examples; no customer-specific questionnaire or assessment data is included.

## Public demo

After the first successful deployment, open <https://dineshkumar-beep.github.io/manufacturing-audit-dashboard/>.

### Enable the public demo the first time

1. Open this repository and select **Settings**.
2. Select **Pages** in the sidebar.
3. Under **Build and deployment**, set **Source** to **GitHub Actions**.
4. Open **Actions**, select **Deploy dashboard to GitHub Pages**, then select **Run workflow** on the `main` branch.
5. After the run succeeds, open the public demo link above.

## Run locally

1. Install Python 3 if it is not already available.
2. Open a terminal in this folder.
3. Start a local web server:

   ```sh
   python3 -m http.server 8000
   ```

   On Windows, use `py -m http.server 8000`.
4. Open <http://localhost:8000> in a browser.
5. Press `Ctrl+C` in the terminal to stop the server.

## Features

- Search and filter questions by status and process.
- Track status, evidence notes, action plans, owners, and dates.
- Attach evidence to individual questions and preview supported images, PDFs, and text files.
- Export the assessment to CSV.

Assessment changes are kept in the current browser's local storage; evidence files are kept in IndexedDB on that device. They are not uploaded or shared. Do not commit confidential questionnaires, responses, or evidence to this public repository.
