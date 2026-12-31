using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using Windows.Data.Pdf;
using Windows.Storage.Streams;

namespace ScriptLatch
{
    // No file association, shell open, temporary document, clipboard or print path.
    internal sealed class Viewer
    {
        public sealed class Document
        {
            public int Index {get;set;}
            public string Name {get;set;}
            public string Kind {get;set;}
            public bool Supported {get;set;}
        }

        internal readonly Window Window;
        internal bool Displayed {get;private set;}
        private readonly ListBox list;
        private readonly Image image;
        private readonly ScrollViewer scroll;
        private readonly TextBlock message,number;
        private readonly Button previous,next,larger,smaller,fit;
        private readonly Payload payload;
        private readonly Action markViewed;
        private readonly string watermark;
        private int current=-1;
        private uint page,pages;
        private double zoom=1;
        private bool busy;
        private PdfDocument pdf;
        private Stream source;
        private IRandomAccessStream random;

        private static Document Describe(Asset asset,int index)
        {
            var ext=Path.GetExtension(asset.path).ToLowerInvariant();
            bool supported=asset.size>0 && new[]{".pdf",".png",".jpg",".jpeg",".gif",".bmp"}.Contains(ext);
            return new Document {Index=index,Name=asset.path,Supported=supported,
                Kind=!supported?"不支持查看":ext==".gif"?"GIF · 首帧":ext.Substring(1).ToUpperInvariant()};
        }

        internal Viewer(Window owner,Payload bundle,string identity,Action onFirstPage)
        {
            payload=bundle;
            markViewed=onFirstPage;
            watermark=identity;
            using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("Viewer.xaml"))
                Window=(Window)XamlReader.Load(stream);
            Window.Width=Math.Min(Window.Width,SystemParameters.WorkArea.Width-12);
            Window.Height=Math.Min(Window.Height,SystemParameters.WorkArea.Height-12);
            if(owner.IsVisible) Window.Owner=owner;
            Window.Icon=owner.Icon;
            ((Image)Window.FindName("Mark")).Source=owner.Icon;
            ((TextBlock)Window.FindName("Identity")).Text=identity;
            ((TextBlock)Window.FindName("Count")).Text="资料目录  ·  "+payload.Files.Length;
            list=(ListBox)Window.FindName("Files");
            image=(Image)Window.FindName("Page");
            scroll=(ScrollViewer)Window.FindName("Scroll");
            message=(TextBlock)Window.FindName("Message");
            number=(TextBlock)Window.FindName("Number");
            previous=(Button)Window.FindName("Previous");
            next=(Button)Window.FindName("Next");
            larger=(Button)Window.FindName("Larger");
            smaller=(Button)Window.FindName("Smaller");
            fit=(Button)Window.FindName("Fit");
            var documents=payload.Files.Select(Describe).ToArray();
            list.ItemsSource=documents;
            list.SelectionChanged+=async(s,e)=>await ShowPage(0);
            previous.Click+=async(s,e)=>{if(page>0) await ShowPage(page-1);};
            next.Click+=async(s,e)=>{if(page+1<pages) await ShowPage(page+1);};
            larger.Click+=(s,e)=>Resize(zoom+.25);
            smaller.Click+=(s,e)=>Resize(zoom-.25);
            fit.Click+=(s,e)=>Resize(1);
            scroll.SizeChanged+=(s,e)=>Resize(zoom);
            ((Button)Window.FindName("Exit")).Click+=(s,e)=>Window.Close();
            Window.PreviewKeyDown+=(s,e)=>{
                if(e.Key==Key.Escape) Window.Close();
                if(Keyboard.Modifiers==ModifierKeys.Control && (e.Key==Key.C || e.Key==Key.S || e.Key==Key.P))
                    e.Handled=true;
            };
            Window.Closing+=(s,e)=>{if(busy) e.Cancel=true;};
            Window.Closed+=(s,e)=>{image.Source=null;CloseDocument();};
            Window.Loaded+=(s,e)=>{
                if(list.SelectedIndex<0) list.SelectedItem=documents.FirstOrDefault(d=>d.Supported)??documents[0];
            };
            Resize(1);
        }

        private void Resize(double ratio)
        {
            zoom=Math.Min(3,Math.Max(.5,ratio));
            image.Width=Math.Max(1,(scroll.ActualWidth-54)*zoom);
            bool ready=!busy && image.Source!=null;
            smaller.IsEnabled=ready && zoom>.5;
            larger.IsEnabled=ready && zoom<3;
            fit.IsEnabled=ready;
            fit.Content=zoom==1?"适应宽度":zoom.ToString("P0");
            previous.IsEnabled=ready && page>0;
            next.IsEnabled=ready && page+1<pages;
            number.Text=ready?(page+1)+" / "+pages:"—";
        }

        private void CloseDocument()
        {
            current=-1;
            pdf=null;
            if(random!=null) random.Dispose();
            if(source!=null) source.Dispose();
            random=null;
            source=null;
        }

        internal async Task ShowPage(uint target)
        {
            var doc=list.SelectedItem as Document;
            if(busy || doc==null) return;
            busy=true;
            list.IsEnabled=false;
            image.Source=null;
            message.Text="正在验证并读取资料…";
            Resize(doc.Index==current?zoom:1);
            try {
                if(doc.Index!=current) CloseDocument();
                if(!doc.Supported) {
                    message.Text="此文件不支持查看，不会导出或调用其他程序。\n支持 PDF、JPG、PNG、BMP 和 GIF 首帧。";
                    return;
                }
                BitmapSource bitmap;
                if(doc.Kind=="PDF") {
                    if(pdf==null) {
                        source=payload.Seekable(doc.Index);
                        random=RandomAccess(source);
                        var open=PdfDocument.LoadFromStreamAsync(random);
                        var task=new TaskCompletionSource<PdfDocument>(TaskCreationOptions.RunContinuationsAsynchronously);
                        open.Completed=(o,status)=>{try{task.SetResult(o.GetResults());}catch(Exception e){task.SetException(e);}};
                        pdf=await task.Task;
                        pages=pdf.PageCount;
                    }
                    if(target>=pages) throw new InvalidDataException();
                    using(var pdfPage=pdf.GetPage(target))
                    using(var png=new MemoryStream())
                    using(var output=RandomAccess(png)) {
                        var bounds=pdfPage.Size;
                        if(!(bounds.Width>0 && bounds.Height>0)) throw new InvalidDataException();
                        var scale=2400/Math.Max(bounds.Width,bounds.Height);
                        var options=new PdfPageRenderOptions {
                            DestinationWidth=(uint)Math.Max(1,bounds.Width*scale),
                            DestinationHeight=(uint)Math.Max(1,bounds.Height*scale)
                        };
                        var done=new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                        var render=pdfPage.RenderToStreamAsync(output,options);
                        render.Completed=(o,status)=>{try{o.GetResults();done.SetResult(true);}catch(Exception e){done.SetException(e);}};
                        await done.Task;
                        png.Position=0;
                        bitmap=Decode(png,"PNG");
                    }
                } else {
                    pages=1;
                    bitmap=await Task.Run(()=>{
                        using(var stream=payload.Seekable(doc.Index)) return Decode(stream,doc.Kind);
                    });
                }
                var result=Stamp(bitmap);
                if(!Displayed) {
                    markViewed();
                    Displayed=true;
                }
                current=doc.Index;
                page=target;
                image.Source=result;
                message.Text="";
                scroll.ScrollToHome();
                if(SystemParameters.ClientAreaAnimation)
                    image.BeginAnimation(UIElement.OpacityProperty,new DoubleAnimation(.5,1,TimeSpan.FromMilliseconds(160)));
            } catch(Exception ex) {
                CloseDocument();
                message.Text=ex is InvalidDataException && ex.Message.Contains("加密数据") ? ex.Message :
                    "无法显示该资料。请检查文件是否损坏、加密或超出预览限制。";
            } finally {
                busy=false;
                list.IsEnabled=true;
                Resize(zoom);
            }
        }

        // The in-box C# compiler sees split Windows.*.winmd references, while
        // this framework extension uses the SDK's combined Windows.winmd type.
        private static IRandomAccessStream RandomAccess(Stream stream)
        {
            return (IRandomAccessStream)typeof(WindowsRuntimeStreamExtensions)
                .GetMethod("AsRandomAccessStream",new[]{typeof(Stream)}).Invoke(null,new object[]{stream});
        }

        private static BitmapSource Decode(Stream stream,string kind)
        {
            BitmapDecoder decoder;
            const BitmapCreateOptions flags=BitmapCreateOptions.IgnoreColorProfile;
            const BitmapCacheOption cache=BitmapCacheOption.None;
            switch(kind) {
                case "JPEG": case "JPG": decoder=new JpegBitmapDecoder(stream,flags,cache);break;
                case "PNG": decoder=new PngBitmapDecoder(stream,flags,cache);break;
                case "BMP": decoder=new BmpBitmapDecoder(stream,flags,cache);break;
                case "GIF · 首帧": decoder=new GifBitmapDecoder(stream,flags,cache);break;
                default: throw new InvalidDataException();
            }
            var frame=decoder.Frames[0];
            if((long)frame.PixelWidth*frame.PixelHeight>64000000 || frame.PixelWidth>32768 || frame.PixelHeight>32768)
                throw new InvalidDataException();
            BitmapSource result=frame;
            double scale=2600d/Math.Max(frame.PixelWidth,frame.PixelHeight);
            if(scale<1) result=new TransformedBitmap(frame,new ScaleTransform(scale,scale));
            // Finish decoding before the encrypted backing stream is disposed.
            var copy=new WriteableBitmap(result);
            copy.Freeze();
            return copy;
        }

        private BitmapSource Stamp(BitmapSource sourceImage)
        {
            double scale=Math.Max(1,1000d/Math.Max(sourceImage.PixelWidth,sourceImage.PixelHeight));
            int width=(int)(sourceImage.PixelWidth*scale),height=(int)(sourceImage.PixelHeight*scale);
            var visual=new DrawingVisual();
            var rect=new Rect(0,0,width,height);
            using(var draw=visual.RenderOpen()) {
                draw.DrawRectangle(Brushes.White,null,rect);
                draw.DrawImage(sourceImage,rect);
                // The pale offset remains visible on dark photographs.
                var font=new Typeface("Consolas");
                double size=Math.Max(16,Math.Min(38,width/42));
                var mark=new FormattedText(watermark,CultureInfo.InvariantCulture,FlowDirection.LeftToRight,
                    font,size,new SolidColorBrush(Color.FromArgb(68,32,66,118)),1);
                var light=new FormattedText(watermark,CultureInfo.InvariantCulture,FlowDirection.LeftToRight,
                    font,size,new SolidColorBrush(Color.FromArgb(80,255,255,255)),1);
                double dx=mark.Width*1.45,dy=mark.Height*7;
                draw.PushTransform(new RotateTransform(-24,width/2d,height/2d));
                for(double y=height/2d-mark.Height/2-Math.Ceiling(height/dy)*dy;y<height+width;y+=dy)
                    for(double x=width/2d-mark.Width/2-Math.Ceiling((width+height)/dx)*dx;x<width+height;x+=dx) {
                        draw.DrawText(light,new Point(x+size/20,y+size/20));
                        draw.DrawText(mark,new Point(x,y));
                    }
                draw.Pop();
            }
            var result=new RenderTargetBitmap(width,height,96,96,PixelFormats.Pbgra32);
            result.Render(visual);
            result.Freeze();
            return result;
        }
    }
}
