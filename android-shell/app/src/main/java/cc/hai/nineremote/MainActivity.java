package cc.hai.nineremote;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.widget.Toast;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

// One full-screen WebView on the 9Remote web app. The hardware Back key is handled here, not
// by browser history, so the exit prompt works even before the user has touched the page.
public class MainActivity extends Activity {
    // Must match web/shared/lib/nativeShell.js.
    private static final String SHELL_BRIDGE = "NineRemoteShell";
    private static final String BACK_HOOK_JS =
            "(function(c){var f=window.__nineRemoteShellBack;return f?f(c):''})(%s)";
    private static final String BACK_HANDLED = "\"handled\"";
    private static final String BACK_EXIT = "\"exit\"";

    private static final int FILE_REQUEST = 1;
    private static final int MIC_REQUEST = 2;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingMic;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Personal sideloaded build: allow chrome://inspect over ADB.
        WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);

        web.addJavascriptInterface(new Bridge(), SHELL_BRIDGE);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String scheme = req.getUrl().getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) return false;
                openExternal(req.getUrl());
                return true;
            }
        });
        web.setWebChromeClient(new ChromeClient());
        setContentView(web);

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(BuildConfig.START_URL);
    }

    // targetSdk 34 without enableOnBackInvokedCallback: the system still routes Back here.
    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        handleBack();
    }

    // The page decides first: on the root view it opens its exit popup (or exits when that is
    // already up); elsewhere it walks web history, or steps up itself when there is none.
    private void handleBack() {
        String js = String.format(BACK_HOOK_JS, web.canGoBack());
        web.evaluateJavascript(js, (answer) -> {
            if (BACK_HANDLED.equals(answer)) return;
            if (BACK_EXIT.equals(answer)) { finish(); return; }
            if (web.canGoBack()) web.goBack();
            else confirmExit();
        });
    }

    // Fallback for pages without the hook (login, a page still loading).
    private void confirmExit() {
        new AlertDialog.Builder(this)
                .setTitle(R.string.exit_title)
                .setMessage(R.string.exit_message)
                .setPositiveButton(R.string.exit_confirm, (d, w) -> finish())
                .setNegativeButton(R.string.exit_stay, null)
                .show();
    }

    private void openExternal(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException ignored) {
            // No app handles this scheme: nothing to open.
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != FILE_REQUEST || fileCallback == null) return;
        fileCallback.onReceiveValue(pickedUris(resultCode, data));
        fileCallback = null;
    }

    // parseResult only reads getData(); the photo picker and multi-select hand back ClipData.
    private static Uri[] pickedUris(int resultCode, Intent data) {
        if (resultCode != RESULT_OK || data == null) return null;
        ClipData clip = data.getClipData();
        if (clip != null && clip.getItemCount() > 0) {
            Uri[] uris = new Uri[clip.getItemCount()];
            for (int i = 0; i < uris.length; i++) uris[i] = clip.getItemAt(i).getUri();
            return uris;
        }
        Uri one = data.getData();
        return one == null ? null : new Uri[]{one};
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != MIC_REQUEST || pendingMic == null) return;
        boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (granted) pendingMic.grant(pendingMic.getResources());
        else pendingMic.deny();
        pendingMic = null;
    }

    private class ChromeClient extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            try {
                Intent intent = params.createIntent();
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                startActivityForResult(intent, FILE_REQUEST);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                return false;
            }
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            runOnUiThread(() -> {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(request.getResources());
                    return;
                }
                pendingMic = request;
                requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC_REQUEST);
            });
        }
    }

    // A download being written into Downloads, chunk by chunk from the page.
    private static final class PendingSave {
        final java.io.OutputStream out;
        final Uri uri;
        final String name;
        PendingSave(java.io.OutputStream out, Uri uri, String name) { this.out = out; this.uri = uri; this.name = name; }
    }

    private final java.util.Map<String, PendingSave> saves = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.concurrent.atomic.AtomicInteger saveSeq = new java.util.concurrent.atomic.AtomicInteger();

    private class Bridge {
        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(MainActivity.this::finish);
        }

        // Host download link → system DownloadManager: written straight to Downloads, notification, auto-resume.
        @JavascriptInterface
        public boolean downloadUrl(String url, String name, String mime) {
            Uri uri = url == null ? null : Uri.parse(url);
            if (uri == null || !("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) return false;
            String safe = name == null || name.isEmpty() ? "download" : name.replaceAll("[\\\\/:*?\"<>|]", "_");
            try {
                DownloadManager.Request req = new DownloadManager.Request(uri)
                        .setTitle(safe)
                        .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                if (mime != null && !mime.isEmpty()) req.setMimeType(mime);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safe);
                } else {
                    req.setDestinationInExternalFilesDir(MainActivity.this, Environment.DIRECTORY_DOWNLOADS, safe);
                }
                DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                if (dm == null) return false;
                dm.enqueue(req);
            } catch (RuntimeException e) {
                return false;
            }
            runOnUiThread(() -> Toast.makeText(MainActivity.this, getString(R.string.download_started, safe), Toast.LENGTH_SHORT).show());
            return true;
        }

        // WebView drops <a download> on a blob, so the page streams the file here instead.
        @JavascriptInterface
        public String saveBegin(String name, String mime) {
            String safe = name == null ? "download" : name.replaceAll("[\\\\/:*?\"<>|]", "_");
            if (safe.isEmpty()) safe = "download";
            String type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
            try {
                java.io.OutputStream out;
                Uri uri = null;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    values.put(MediaStore.Downloads.MIME_TYPE, type);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);
                    uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return null;
                    out = getContentResolver().openOutputStream(uri);
                } else {
                    java.io.File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    out = new java.io.FileOutputStream(new java.io.File(dir, safe));
                }
                if (out == null) return null;
                String id = String.valueOf(saveSeq.incrementAndGet());
                saves.put(id, new PendingSave(out, uri, safe));
                return id;
            } catch (Exception e) {
                return null;
            }
        }

        @JavascriptInterface
        public boolean saveChunk(String id, String base64) {
            PendingSave s = saves.get(id);
            if (s == null) return false;
            try {
                s.out.write(Base64.decode(base64, Base64.DEFAULT));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean saveEnd(String id) {
            PendingSave s = saves.remove(id);
            if (s == null) return false;
            try {
                s.out.close();
                if (s.uri != null) {
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContentResolver().update(s.uri, done, null, null);
                }
                runOnUiThread(() -> Toast.makeText(MainActivity.this, getString(R.string.saved_to_downloads, s.name), Toast.LENGTH_SHORT).show());
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void saveAbort(String id) {
            PendingSave s = saves.remove(id);
            if (s == null) return;
            try { s.out.close(); } catch (Exception ignored) { }
            if (s.uri != null) {
                try { getContentResolver().delete(s.uri, null, null); } catch (Exception ignored) { }
            }
        }
    }
}
