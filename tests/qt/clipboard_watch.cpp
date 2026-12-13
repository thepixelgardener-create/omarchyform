// Change the clipboard while each of the board's text fields is open, and count
// requests for what it holds. A field may ask which formats are on offer; it
// must never ask for the text itself. On Wayland that text comes from whichever
// client owns the clipboard, for as long as it cares to send, and Qt 6.12.0's
// TextInput asked for all of it on every change, with nobody pasting.
// prepare(step) opens one field at a time and names it. Nothing here pastes.
// Built and run by tests/clipboard.js; Qt's public headers are enough.
#include <QClipboard>
#include <QElapsedTimer>
#include <QGuiApplication>
#include <QInputMethodEvent>
#include <QMimeData>
#include <QQuickItem>
#include <QQuickView>
#include <QUrl>
#include <cstdio>

// The clipboard deletes the data it held when it is given new data, so the
// count lives outside any one of them.
static int reads = 0;

class CountingMimeData final : public QMimeData {
protected:
    QVariant retrieveData(const QString &format, QMetaType type) const override {
        ++reads;
        return QMimeData::retrieveData(format, type);
    }
};

static void settle(int ms)
{
    QElapsedTimer clock;
    clock.start();
    while (clock.elapsed() < ms)
        QCoreApplication::processEvents(QEventLoop::AllEvents, 10);
}

static void change(QClipboard::Mode mode)
{
    auto *data = new CountingMimeData;
    static int offer = 0;
    switch (offer++ % 6) {
    case 0: data->setText(QStringLiteral("clipboard text that no field may read")); break;
    case 1: data->setData("text/plain;charset=utf-8", QByteArray("finite UTF-8 text")); break;
    case 2: data->setUrls({QUrl("https://example.invalid/finite")}); break;
    case 3: data->setHtml("<b>finite HTML</b>"); break;
    case 4: data->setData("image/png", QByteArray("finite invalid image fixture")); break;
    default: break;
    }
    QGuiApplication::clipboard()->setMimeData(data, mode);
}

int main(int argc, char **argv)
{
    QGuiApplication app(argc, argv);
    if (argc < 2) {
        std::fprintf(stderr, "usage: clipboard_watch scene.qml\n");
        return 2;
    }
    change(QClipboard::Clipboard);
    QQuickView view;
    view.setSource(QUrl::fromLocalFile(QString::fromLocal8Bit(argv[1])));
    if (view.status() != QQuickView::Ready) {
        for (const auto &error : view.errors())
            std::fprintf(stderr, "%s\n", qPrintable(error.toString()));
        return 2;
    }
    view.show();
    settle(300);
    for (const auto *name : {"browser-field", "find-field", "command-query", "connector-label"}) {
        if (view.rootObject()->findChildren<QObject *>(QString::fromLatin1(name)).size() != 2) {
            std::fprintf(stderr, "FAIL: missing production fields: %s\n", name);
            return 2;
        }
    }
    std::printf("Qt %s\n", qVersion());

    QObject *scene = view.rootObject();
    QClipboard *clipboard = QGuiApplication::clipboard();
    for (int step = 0; step < 14; ++step) {
        QVariant name;
        if (!QMetaObject::invokeMethod(scene, "prepare", Q_RETURN_ARG(QVariant, name), Q_ARG(QVariant, step))) return 2;
        if (name.toString().isEmpty()) return 2;
        settle(100);
        if (name.toString() == "connector label") {
            auto *editor = view.activeFocusItem();
            if (!editor || editor->objectName() != "connector-label") {
                std::fprintf(stderr, "FAIL: connector label field did not take focus\n");
                return 1;
            }
            QInputMethodEvent commit;
            commit.setCommitString(QString(65, 'x'));
            QCoreApplication::sendEvent(editor, &commit);
            if (editor->property("text").toString() != QString(64, 'x')) {
                std::fprintf(stderr, "FAIL: connector label did not bound an IME commit\n");
                return 1;
            }
        }
        for (int i = 0; i < 6; ++i) {
            change(QClipboard::Clipboard);
            if (clipboard->supportsSelection())
                change(QClipboard::Selection);
            settle(30);
        }
        if (reads != 0) {
            std::fprintf(stderr, "FAIL: %s: %d requests for the clipboard's contents during construction/transitions/offer changes\n",
                         qPrintable(name.toString()), reads);
            return 1;
        }
        std::printf("ok   %s\n", qPrintable(name.toString()));
    }

    view.setSource(QUrl());
    settle(100);
    if (reads != 0) return 1;
    if (argc > 2) {
        view.setSource(QUrl::fromLocalFile(QString::fromLocal8Bit(argv[2])));
        if (view.status() != QQuickView::Ready) return 2;
        settle(50);
        auto *field = view.rootObject()->findChild<QQuickItem *>("ime-field");
        if (!field) return 2;
        field->forceActiveFocus();
        field->setProperty("text", "ab");
        field->setProperty("cursorPosition", 1);
        QInputMethodEvent commit;
        commit.setCommitString("X\nY");
        QCoreApplication::sendEvent(field, &commit);
        if (field->property("text").toString() != "aX Yb") {
            std::fprintf(stderr, "FAIL: IME commit was not normalized\n");
            return 1;
        }
        field->setProperty("cursorPosition", 2);
        QInputMethodEvent overflow;
        overflow.setCommitString("overflow");
        QCoreApplication::sendEvent(field, &overflow);
        if (field->property("text").toString() != "aX Yb" || reads != 0) {
            std::fprintf(stderr, "FAIL: IME overflow changed existing text or read clipboard\n");
            return 1;
        }
        std::printf("ok   synthetic IME normalization and length\n");
    }
    auto *positive = new CountingMimeData;
    positive->setText("positive control");
    clipboard->setMimeData(positive);
    // A count of zero means something only if a read would have shown in it.
    reads = 0;
    const QString text = clipboard->text();
    if (reads == 0 || text.isEmpty()) {
        std::fprintf(stderr, "FAIL: reading the clipboard was not counted, so nothing above was measured\n");
        return 1;
    }
    std::printf("CLIPBOARD_TESTS_PASSED\n");
    return 0;
}
