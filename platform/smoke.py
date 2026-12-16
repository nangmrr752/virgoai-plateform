"""Run against a disposable Compose installation."""
import os, re
from playwright.sync_api import expect
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROME'))
    page = browser.new_page(viewport={"width": 320, "height": 640})
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda error: (print(error), errors.append(str(error))))
    page.goto(os.environ["ORIGIN"])
    page.wait_for_selector('input[name=email]')
    for name, value in dict(key=os.environ['SETUP_KEY'], name='Virgo Labs',
                            email='qa@example.org', password=os.environ['SETUP_KEY'],
                            model='local-model').items():
        if page.locator(f'[name={name}]').count():
            page.fill(f'[name={name}]', value)
    page.click('form button.primary')
    page.wait_for_selector('header')
    for width in (320, 390, 768, 1440):
        page.set_viewport_size({"width": width, "height": 800})
        for module in ('Overview', 'Admin', 'Chat', 'Coder', 'Security', 'Studio', 'Bots', 'Agents', 'Knowledge'):
            if width <= 760:
                page.click('[aria-label="Open menu"]')
            page.locator("aside").get_by_role("button", name=module, exact=True).click()
            page.wait_for_selector('header strong:text-is("'+module+'")')
            if module == "Admin":
                page.get_by_role("button",name="People", exact=True).click()
                page.wait_for_selector('input[name=email]')
            page.wait_for_timeout(250)
            assert not page.locator('[role=alert]').count(), module
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth && document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth'), (width, module)
            if module == 'Coder' and width <= 760:
                tabs = page.locator('.coding')
                tabs.get_by_text('Code', exact=True).click()
                expect(page.locator('.workbench')).to_be_visible()
                expect(page.locator('.composer')).to_be_hidden()
                tabs.get_by_text('Chat', exact=True).click()
                expect(page.locator('.composer')).to_be_visible()
            if module == 'Studio':
                page.get_by_role("button", name="Open canvas", exact=True).click()
                expect(page.locator(".vg-card")).to_have_count(5)
                if width <= 1050:
                    page.select_option('[aria-label="Add node"]', 'variable')
                else:
                    page.get_by_role("button", name="Variable", exact=True).click()
                expect(page.locator(".vg-card")).to_have_count(6)
                page.click('[aria-label="Delete node"]')
                expect(page.locator(".vg-card")).to_have_count(5)
                page.click('[aria-label="Close canvas"]')
                page.get_by_role("button", name="Create workflow", exact=True).click()
                page.locator(".flow textarea").fill("Summarize")
                page.get_by_text("Add step", exact=True).click()
                page.locator(".flow input:not([type=hidden])").fill("review")
                page.locator(".flow textarea").first.fill("Review")
                page.locator(".flow textarea").last.fill("Finish")
                page.click('[aria-label="Move earlier"]')
                expect(page.locator(".graph .block").first).to_contain_text("Condition")
                assert page.locator(".flow").evaluate("e => e.scrollWidth <= e.clientWidth")
                page.click('[aria-label="Close"]')
            if module == 'Overview':
                page.screenshot(path=f'/tmp/virgo-{width}.png')
            if module == 'Chat':
                assert page.locator('.composer').bounding_box()['y'] < 750
        print(width, 'passed')
    page.locator('aside').get_by_role("button", name="Coder", exact=True).click()
    page.get_by_role("button", name="Test runner", exact=True).click()
    page.get_by_text('JavaScript test runner',exact=True).click()
    page.get_by_text('Run tests',exact=True).click()
    expect(page.locator('.lab').first.locator('pre')).to_contain_text('Tests passed: 1')
    page.locator('.lab').first.locator('textarea').last.fill('test("wrong", false)')
    page.get_by_text('Run tests',exact=True).click()
    expect(page.locator('.lab').first.locator('pre')).to_contain_text('Failed: wrong')
    page.locator('.lab').first.locator('textarea').first.fill('while(true){}')
    page.get_by_text('Run tests',exact=True).click()
    expect(page.locator('.lab').first.locator('pre')).to_contain_text('interrupted')
    if os.getenv("TEST_PREVIEW"):
        page.get_by_role("button", name="Project files", exact=True).click()
        page.get_by_text('test/repo · virgo/demo',exact=True).click()
        page.get_by_text('Open',exact=True).click()
        page.get_by_text('Screenshots',exact=True).click()
        expect(page.locator('.lab img')).to_have_count(2,timeout=20000)
        assert page.locator('.lab img').first.evaluate('img=>img.naturalWidth')==390
        print("Executor screenshots passed")
    import io
    import zipfile
    page.locator("aside").get_by_role("button", name="Chat", exact=True).click()
    attachment = page.locator('.composer input[type=file]')
    draft = page.locator('.composer textarea')
    doc = io.BytesIO()
    with zipfile.ZipFile(doc, "w") as z:
        z.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Document fixture</w:t></w:r></w:p></w:body></w:document>')
    attachment.set_input_files(dict(name='test.docx',mimeType='application/octet-stream',buffer=doc.getvalue()))
    expect(draft).to_have_value(re.compile("Document fixture"))
    draft.fill('')
    source=browser.new_page()
    source.set_content('<p>Reference fixture</p>')
    attachment.set_input_files(dict(name='test.pdf',mimeType='application/pdf',buffer=source.pdf()))
    source.close()
    expect(draft).to_have_value(re.compile("Reference fixture"))
    page.route('**/api/chat/Chat',lambda route: route.fulfill(body='{"step":1}\n{"text":"**Verified**"}\n{"done":true}\n') if route.request.method=='POST' else route.continue_())
    page.click('[aria-label=Send]')
    page.wait_for_selector('.markdown strong')
    if page.get_by_text('Start voice chat').count():
        page.evaluate("""() => {
          navigator.mediaDevices.getUserMedia=async()=>{
            const ac=new AudioContext(),osc=ac.createOscillator(),out=ac.createMediaStreamDestination()
            osc.connect(out);osc.start();osc.stop(ac.currentTime+0.55)
            window.testTrack=out.stream.getAudioTracks()[0]
            return out.stream
          }
        }""")
        page.route('**/voice/transcribe',lambda route: route.fulfill(json={'text':'Voice test'}))
        page.route('**/voice/speech',lambda route: route.fulfill(status=503,json={'error':'Speech fixture unavailable'}))
        page.get_by_text('Start voice chat').click()
        page.get_by_text('Speech fixture unavailable').wait_for(timeout=10000)
        assert page.evaluate('window.testTrack.readyState')=='ended'
        page.get_by_text('Speech fixture unavailable').click()
        page.get_by_text('Start voice chat').click()
        page.get_by_text('Listening · Stop').click()
        assert page.evaluate('window.testTrack.readyState')=='ended'
    print('Document and conversation checks passed')
    assert not errors, errors
    browser.close()
