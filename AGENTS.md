# OneVet Network development conventions

- Extend the existing React, Vite, FastAPI and Supabase app. Keep code readable and follow the existing project structure. Use plain CSS and the existing stack for normal feature work.
- Preserve working public directory endpoints, current data and external application links. Connect interfaces to real functionality. Label planned features as planned and keep fixture data in tests.
- Follow Anthony Brunelle’s OneVet design. Use the OneVet shield, navy and white, red primary actions, Montserrat headings and Public Sans body text. Keep the shared public header, page navigation and footer consistent.
- Use ordinary sections, headings, lists, tables and subtle separators. Keep spacing and type consistent. Reserve status colors for validation and similar actionable states. Avoid decorative borders, badges, icons, nested cards, heavy shadows and gradients.
- Use labeled controls, keyboard focus indicators and readable contrast. Check desktop and mobile layouts in a browser, including loading, empty and error states.
- Keep directory browsing public and private data owner-scoped. Validate bearer tokens through Supabase Auth in FastAPI. Derive identity from the verified user and use RLS with grants limited to the fields clients can update. Keep passwords and email changes in Supabase Auth. Public registrations use the veteran role.
- Collect only the fields approved in the SRS. Exclude Social Security and VA file numbers, disability ratings, discharge characterization, medical or HIPAA-protected data, personal uploads and unrestricted sensitive text.
- Use additive migrations. Keep secrets in ignored local environment files and use only public Supabase keys in browser configuration. Pushing, merging, deploying, and changing the live database require the project owner’s approval.
