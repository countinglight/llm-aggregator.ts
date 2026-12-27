# Application icon

The icon is drawn by `scripts/icon/draw.py` from `scripts/icon/owl-cut.png`, the owl painting
shared with LucidDream, OwlBreath and Athena Lab. To change it, edit the script and run:

```bash
pip install pillow numpy
npm run build:icons
```

It writes these files, which are committed:

- `public/icons/llm-aggregator.icns`: macOS package
- `public/icons/llm-aggregator.ico`: Windows package
- `public/icons/llm-aggregator.png`: Linux package, tray, and the Dock during `npm run dev`
- `public/favicon.png`: page icon

The `llmicon.*` files in this folder are the earlier icon and are no longer used.
