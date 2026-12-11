package top.sushuheng.seekdeck;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.util.Base64;

import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.concurrent.TimeUnit;

/** Bundled ML Kit Chinese+Latin. Nothing is sent off device by this bridge operation. */
final class LocalImageOcr {
    private static final int MAX_INPUT = 12 * 1024 * 1024;
    private static final int MAX_ENCODED = ((MAX_INPUT + 2) / 3) * 4;
    private static final int MAX_SIDE = 3072;
    private static final int MAX_TEXT = 6000;

    static String recognize(String encoded) throws Exception {
        if (encoded.isEmpty() || encoded.length() > MAX_ENCODED) throw new IOException();
        byte[] bytes = Base64.decode(encoded, Base64.NO_WRAP);
        if (bytes.length == 0 || bytes.length > MAX_INPUT) throw new IOException();
        Bitmap image = decode(bytes);
        try (TextRecognizer worker = TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build())) {
            String text = Tasks.await(worker.process(InputImage.fromBitmap(image, 0)), 25, TimeUnit.SECONDS).getText();
            if (text == null) return "";
            text = text.trim();
            if (text.length() <= MAX_TEXT) return text;
            int end = Character.isHighSurrogate(text.charAt(MAX_TEXT - 1)) ? MAX_TEXT - 1 : MAX_TEXT;
            return text.substring(0, end);
        }
    }

    private static Bitmap decode(byte[] bytes) throws IOException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (options.outWidth <= 0 || options.outHeight <= 0) throw new IOException();
        options.inJustDecodeBounds = false;
        options.inSampleSize = 1;
        options.inPreferredConfig = Bitmap.Config.ARGB_8888;
        while (Math.max(options.outWidth, options.outHeight) / options.inSampleSize > MAX_SIDE) options.inSampleSize *= 2;
        Bitmap image = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
        if (image == null) throw new IOException();
        Matrix m = new Matrix();
        int orientation = ExifInterface.ORIENTATION_NORMAL;
        try (ByteArrayInputStream stream = new ByteArrayInputStream(bytes)) {
            orientation = new ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, orientation);
        } catch (IOException | RuntimeException ignored) {
            // PNG or older image codecs can decode successfully even without EXIF support.
        }
        switch (orientation) {
            case ExifInterface.ORIENTATION_FLIP_HORIZONTAL: m.setScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_180: m.setRotate(180); break;
            case ExifInterface.ORIENTATION_FLIP_VERTICAL: m.setScale(1, -1); break;
            case ExifInterface.ORIENTATION_TRANSPOSE: m.setRotate(90); m.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_90: m.setRotate(90); break;
            case ExifInterface.ORIENTATION_TRANSVERSE: m.setRotate(-90); m.postScale(-1, 1); break;
            case ExifInterface.ORIENTATION_ROTATE_270: m.setRotate(270); break;
            default: break;
        }
        if (m.isIdentity()) return image;
        Bitmap rotated = Bitmap.createBitmap(image, 0, 0, image.getWidth(), image.getHeight(), m, true);
        if (rotated != image) image.recycle();
        return rotated;
    }

    private LocalImageOcr() {}
}
