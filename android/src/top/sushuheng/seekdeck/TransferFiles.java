package top.sushuheng.seekdeck;
import android.content.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import java.io.*;

public final class TransferFiles extends ContentProvider {
    private File file(Uri u){
        String n=u.getLastPathSegment();
        if(n==null||!n.matches("[a-zA-Z0-9._-]{1,120}")||n.equals(".")||n.equals(".."))throw new IllegalArgumentException();
        return new File(new File(getContext().getCacheDir(),"transfer"),n);
    }
    static Uri uri(File f){return Uri.parse("content://top.sushuheng.seekdeck.transfer/out/"+f.getName());}
    @Override public boolean onCreate(){return true;}
    @Override public ParcelFileDescriptor openFile(Uri u,String m)throws FileNotFoundException{
        if(!"r".equals(m))throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file(u),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public String getType(Uri u){String m=MimeTypeMap.getSingleton().getMimeTypeFromExtension(MimeTypeMap.getFileExtensionFromUrl(u.toString()));return m==null?"application/octet-stream":m;}
    @Override public Cursor query(Uri u,String[] p,String s,String[] a,String sort){
        File f=file(u);String[] cols=p!=null?p:new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor c=new MatrixCursor(cols);Object[] row=new Object[cols.length];
        for(int i=0;i<cols.length;i++){if(OpenableColumns.DISPLAY_NAME.equals(cols[i]))row[i]=f.getName();if(OpenableColumns.SIZE.equals(cols[i]))row[i]=f.length();}
        if(f.exists())c.addRow(row);return c;
    }
    @Override public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
}
