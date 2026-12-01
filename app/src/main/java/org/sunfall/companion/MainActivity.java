package org.sunfall.companion;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int OPEN_SAVE = 1;
    private static final int CREATE_SAVE = 2;
    private static final int OPEN_BOOK = 10;
    private static final ExecutorService BOOK_WORKER = Executors.newSingleThreadExecutor();
    private static final int MAX_SAVE_BYTES = 16 * 1024 * 1024;
    private static final String APP_URL = "file:///android_asset/index.html";
    private WebView view;
    private BookLibrary books;
    private boolean bookOperation;
    private byte[] pendingExport;
    private boolean fileOperation;
    private boolean pageReady;
    private Runnable queuedResult;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        pendingExport = (byte[]) getLastNonConfigurationInstance();
        fileOperation = pendingExport != null;
        view = new WebView(this);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setBlockNetworkLoads(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        view.setWebViewClient(new LocalPageClient());
        view.addJavascriptInterface(new SaveFiles(), "AndroidSaveFiles");
        books = new BookLibrary(this);
        view.addJavascriptInterface(new BookControls(), "AndroidBooks");
        FrameLayout root = new FrameLayout(this);
        root.addView(view, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
        ));
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((host, insets) -> {
                android.graphics.Insets safe = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime()
                );
                host.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        root.requestApplyInsets();
        view.loadUrl(APP_URL);
    }

    @Override
    public Object onRetainNonConfigurationInstance() {
        return pendingExport;
    }

    private final class LocalPageClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView webView, WebResourceRequest request) {
            return !APP_URL.equals(request.getUrl().toString());
        }

        @Override
        public void onPageFinished(WebView webView, String url) {
            if (!APP_URL.equals(url)) return;
            pageReady = true;
            Runnable result = queuedResult;
            queuedResult = null;
            if (result != null) result.run();
        }
    }

    public final class BookControls {
        @JavascriptInterface
        public String state() {
            return books.state();
        }

        @JavascriptInterface
        public String data(String name) {
            try {
                return books.data(name);
            } catch (IOException error) {
                return null;
            }
        }

        @JavascriptInterface
        public String image(int book, int page) {
            try {
                return books.image(book, page);
            } catch (IOException error) {
                return null;
            }
        }

        @JavascriptInterface
        public void choose(int book) {
            if (book >= 1 && book <= 4) runOnUiThread(() -> showBookPicker(book));
        }

        @JavascriptInterface
        public void build() {
            runOnUiThread(() -> runBookOperation("Preparing the offline library…", () -> {
                books.build();
                return true;
            }));
        }
    }

    private void showBookPicker(int book) {
        if (fileOperation || bookOperation || isDestroyed()) return;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/pdf");
        try {
            startActivityForResult(intent, OPEN_BOOK + book);
        } catch (ActivityNotFoundException error) {
            bookStatus("Android's file picker is unavailable.", false);
        }
    }

    private interface BookWork {
        boolean run() throws Exception;
    }

    private void runBookOperation(String message, BookWork work) {
        if (bookOperation || isDestroyed()) return;
        bookOperation = true;
        bookStatus(message, true);
        BOOK_WORKER.execute(() -> {
            String outcome = "";
            boolean reload = false;
            try {
                reload = work.run();
            } catch (IOException error) {
                outcome = error.getMessage();
            } catch (Exception error) {
                android.util.Log.e("SunfallBooks", "Could not prepare the offline library.", error);
                outcome = "Could not prepare the offline library. Verify the four PDFs and try again.";
            }
            String status = outcome;
            boolean ready = reload;
            runOnUiThread(() -> {
                bookOperation = false;
                if (isDestroyed()) return;
                if (ready) view.reload();
                else bookStatus(status, false);
            });
        });
    }

    private void bookStatus(String text, boolean busy) {
        whenPageReady(() -> view.evaluateJavascript("window.sunfallBooks.status(" +
            JSONObject.quote(text == null ? "Could not read the file." : text) + ", " + busy + ")", null));
    }

    public final class SaveFiles {
        @JavascriptInterface
        public void exportSave(String json) {
            byte[] data = json.getBytes(StandardCharsets.UTF_8);
            runOnUiThread(() -> showSavePicker(CREATE_SAVE, data));
        }

        @JavascriptInterface
        public void importSave() {
            runOnUiThread(() -> showSavePicker(OPEN_SAVE, null));
        }
    }

    private void showSavePicker(int request, byte[] data) {
        if (fileOperation || isDestroyed()) return;
        boolean exporting = request == CREATE_SAVE;
        if (exporting && (data == null || data.length == 0 || data.length > MAX_SAVE_BYTES)) {
            sendResult("error", "This save is too large to export.");
            return;
        }
        Intent intent = new Intent(exporting ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(exporting ? "application/json" : "*/*");
        if (exporting) intent.putExtra(Intent.EXTRA_TITLE, "sunfall-save-" + LocalDate.now() + ".json");
        pendingExport = data;
        fileOperation = true;
        try {
            startActivityForResult(intent, request);
        } catch (ActivityNotFoundException error) {
            completeFileOperation("error", "Android's file picker is unavailable.");
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request > OPEN_BOOK && request <= OPEN_BOOK + 4) {
            Uri pdf = result == RESULT_OK && data != null ? data.getData() : null;
            if (pdf != null) {
                int book = request - OPEN_BOOK;
                runBookOperation("Checking Book " + book + "…", () -> {
                    books.select(book, pdf);
                    return false;
                });
            }
            return;
        }
        if (request != OPEN_SAVE && request != CREATE_SAVE) return;
        Uri file = data == null ? null : data.getData();
        byte[] export = pendingExport;
        pendingExport = null;
        if (result != RESULT_OK || file == null) {
            fileOperation = false;
            return;
        }
        fileOperation = true;
        new Thread(() -> {
            try {
                if (request == OPEN_SAVE) {
                    String json = readSave(file);
                    runOnUiThread(() -> whenPageReady(() -> sendImport(json, 0)));
                } else {
                    if (export == null) throw new IOException("No pending export");
                    try (OutputStream stream = getContentResolver().openOutputStream(file, "w")) {
                        if (stream == null) throw new IOException("File could not be opened");
                        stream.write(export);
                    }
                    runOnUiThread(() -> completeFileOperation("exported", ""));
                }
            } catch (IOException | SecurityException error) {
                String message = request == OPEN_SAVE
                    ? "Could not read the save. Choose a UTF-8 JSON file up to 16 MB."
                    : "Could not write the save. Choose a file location and try again.";
                runOnUiThread(() -> completeFileOperation("error", message));
            }
        }, "sunfall-save").start();
    }

    private String readSave(Uri file) throws IOException {
        try (InputStream input = getContentResolver().openInputStream(file)) {
            if (input == null) throw new IOException("File could not be opened");
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int size; (size = input.read(buffer)) != -1;) {
                if (data.size() + size > MAX_SAVE_BYTES) throw new IOException("File too large");
                data.write(buffer, 0, size);
            }
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(data.toByteArray())).toString();
        }
    }

    private void sendImport(String json, int offset) {
        if (isDestroyed()) return;
        int end = Math.min(offset + 32768, json.length());
        if (end < json.length() && Character.isHighSurrogate(json.charAt(end - 1))) end--;
        boolean done = end == json.length();
        int next = end;
        view.evaluateJavascript("window.sunfallBackup.readChunk(" +
            JSONObject.quote(json.substring(offset, end)) + ", " + done + ")", result -> {
                if (done) fileOperation = false;
                else sendImport(json, next);
            });
    }

    private void completeFileOperation(String type, String message) {
        pendingExport = null;
        fileOperation = false;
        sendResult(type, message);
    }

    private void sendResult(String type, String message) {
        whenPageReady(() -> view.evaluateJavascript("window.sunfallBackup.status(" +
            JSONObject.quote(type) + ", " + JSONObject.quote(message) + ")", null));
    }

    private void whenPageReady(Runnable result) {
        if (isDestroyed()) return;
        if (pageReady) result.run();
        else queuedResult = result;
    }
}
