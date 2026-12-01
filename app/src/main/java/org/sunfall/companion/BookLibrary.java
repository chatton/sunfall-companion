package org.sunfall.companion;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.util.Base64;

import com.chaquo.python.Python;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.DigestInputStream;
import java.security.MessageDigest;

final class BookLibrary {
    private static final long MAX_PDF_BYTES = 100L * 1024 * 1024;
    private static final String[] STATUSES = {"bleed", "curse", "drenched", "frost", "lightning", "venom"};
    private final Context context;
    private final File root;
    private final File library;

    BookLibrary(Context context) {
        this.context = context.getApplicationContext();
        root = new File(context.getNoBackupFilesDir(), "books");
        library = new File(root, "library-v1");
    }

    String state() {
        JSONArray selected = new JSONArray();
        for (int book = 1; book <= 4; book++) selected.put(pdf(book).isFile());
        return selected.toString();
    }

    boolean ready() {
        return library.isDirectory();
    }

    void select(int book, Uri source) throws Exception {
        Files.createDirectories(root.toPath());
        File incoming = Files.createTempFile(root.toPath(), "import-", ".pdf").toFile();
        try {
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            try (InputStream input = context.getContentResolver().openInputStream(source)) {
                if (input == null) throw new IOException("Unable to open the selected PDF.");
                try (DigestInputStream checked = new DigestInputStream(input, hash);
                     OutputStream output = Files.newOutputStream(incoming.toPath())) {
                    copy(checked, output, MAX_PDF_BYTES);
                }
            }
            byte[] expected = expectedChecksum(book);
            if (!MessageDigest.isEqual(expected, hash.digest())) {
                throw new IOException("Choose the original English v1.0 PDF for Book " + book + ".");
            }
            Files.move(incoming.toPath(), pdf(book).toPath(), StandardCopyOption.ATOMIC_MOVE,
                StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(incoming.toPath());
        }
    }

    void build() throws Exception {
        if (ready()) return;
        for (int book = 1; book <= 4; book++) {
            if (!pdf(book).isFile()) throw new IOException("Select all four original Sunfall PDFs first.");
        }
        File staging = Files.createTempDirectory(root.toPath(), "index-").toFile();
        try {
            File maps = new File(staging, "maps");
            Files.createDirectory(maps.toPath());
            for (int book = 1; book <= 4; book++) {
                try (InputStream input = context.getAssets().open("book-layout/" + book + ".map")) {
                    Files.copy(input, new File(maps, book + ".map").toPath());
                }
            }
            Python.getInstance().getModule("import_books").callAttr("build",
                root.getPath(), maps.getPath(), staging.getPath());
            deleteTree(maps);
            renderArt(staging);
            Files.move(staging.toPath(), library.toPath(), StandardCopyOption.ATOMIC_MOVE);
        } finally {
            deleteTree(staging);
        }
    }

    String data(String name) throws IOException {
        if (!"catalog".equals(name) && !"game".equals(name)) return null;
        File file = new File(library, name + ".json");
        return file.isFile() ? read(file) : null;
    }

    String image(int book, int page) throws IOException {
        if (book < 1 || book > 4 || page < 1 || page > 250) return null;
        File file = new File(library, book + "-" + page + ".jpg");
        return file.isFile() ? dataUrl("image/jpeg", Files.readAllBytes(file.toPath())) : null;
    }

    private File pdf(int book) {
        return new File(root, book + ".pdf");
    }

    private byte[] expectedChecksum(int book) throws Exception {
        try (InputStream input = context.getAssets().open("book-layout/sha256.json")) {
            ByteArrayOutputStream json = new ByteArrayOutputStream();
            copy(input, json, 1024);
            String hex = new JSONArray(new String(json.toByteArray(), StandardCharsets.UTF_8)).getString(book - 1);
            byte[] result = new byte[32];
            for (int index = 0; index < result.length; index++) {
                result[index] = (byte) Integer.parseInt(hex.substring(index * 2, index * 2 + 2), 16);
            }
            return result;
        }
    }

    private void renderArt(File staging) throws Exception {
        JSONArray books = new JSONArray(read(new File(staging, "game.json")));
        File catalogFile = new File(staging, "catalog.json");
        JSONObject catalog = new JSONObject(read(catalogFile));
        for (int book = 1; book <= books.length(); book++) {
            JSONArray opening = books.getJSONObject(book - 1).getJSONArray("opening");
            try (ParcelFileDescriptor file = ParcelFileDescriptor.open(pdf(book), ParcelFileDescriptor.MODE_READ_ONLY);
                 PdfRenderer renderer = new PdfRenderer(file)) {
                for (int i = 0; i < opening.length(); i++) {
                    JSONArray item = opening.getJSONArray(i);
                    if (!"image".equals(item.getString(0))) continue;
                    int page = item.getInt(1);
                    Bitmap bitmap = pageBitmap(renderer, page);
                    try (OutputStream output = Files.newOutputStream(new File(staging, book + "-" + page + ".jpg").toPath())) {
                        if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 85, output)) throw new IOException("Could not save an opening page.");
                    } finally {
                        bitmap.recycle();
                    }
                }
                if (book == 1) catalog.put("statusIcons", statusIcons(renderer));
            }
        }
        Files.write(catalogFile.toPath(), catalog.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static JSONObject statusIcons(PdfRenderer renderer) throws Exception {
        Bitmap page = pageBitmap(renderer, 191);
        JSONObject icons = new JSONObject();
        try {
            for (int i = 0; i < STATUSES.length; i++) {
                int centre = 126 + i * 72;
                Bitmap icon = Bitmap.createBitmap(page, (centre - 29) * 2, (170 - 29) * 2, 116, 116);
                try {
                    ByteArrayOutputStream png = new ByteArrayOutputStream();
                    if (!icon.compress(Bitmap.CompressFormat.PNG, 100, png)) throw new IOException("Could not save a status icon.");
                    icons.put(STATUSES[i], dataUrl("image/png", png.toByteArray()));
                } finally {
                    icon.recycle();
                }
            }
        } finally {
            page.recycle();
        }
        return icons;
    }

    private static Bitmap pageBitmap(PdfRenderer renderer, int pageNumber) {
        try (PdfRenderer.Page page = renderer.openPage(pageNumber - 1)) {
            Bitmap bitmap = Bitmap.createBitmap(page.getWidth() * 2, page.getHeight() * 2, Bitmap.Config.ARGB_8888);
            bitmap.eraseColor(Color.WHITE);
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
            return bitmap;
        }
    }

    private static String read(File file) throws IOException {
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    private static String dataUrl(String type, byte[] bytes) {
        return "data:" + type + ";base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
    }

    private static void copy(InputStream input, OutputStream output, long limit) throws IOException {
        byte[] buffer = new byte[32768];
        long total = 0;
        for (int count; (count = input.read(buffer)) != -1;) {
            total += count;
            if (total > limit) throw new IOException("The selected PDF is too large.");
            output.write(buffer, 0, count);
        }
    }

    private static void deleteTree(File directory) throws IOException {
        File[] children = directory.listFiles();
        if (children != null) {
            for (File child : children) deleteTree(child);
        }
        Files.deleteIfExists(directory.toPath());
    }
}
