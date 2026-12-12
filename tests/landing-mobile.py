"""Browser regressions. Start Foodle, install Python playwright + its Chromium,
then run: python tests/landing-mobile.py. Override FOODLE_URL / CHROME_PATH as needed.
"""
import os
import unittest
from playwright.sync_api import sync_playwright

URL = os.getenv('FOODLE_URL', 'http://127.0.0.1:4173')


class Landing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.driver = sync_playwright().start()
        cls.addClassCleanup(cls.driver.stop)
        cls.browser = cls.driver.chromium.launch(executable_path=os.getenv('CHROME_PATH'),
            args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        cls.addClassCleanup(cls.browser.close)

    def page(self, width, height):
        page = self.browser.new_page(viewport={'width': width, 'height': height},
            is_mobile=width <= 860, has_touch=True, reduced_motion='reduce')
        self.addCleanup(page.close)
        response = page.goto(URL)
        assert response is not None and response.ok
        return page

    def test_scene_and_access_remain_separate_while_scrolling(self):
        for width, height in [(320, 568), (390, 844), (860, 600), (861, 600), (1440, 900)]:
            with self.subTest(width=width):
                p = self.page(width, height)
                scene = p.locator('#cafe-stage canvas')
                scene.wait_for(state='attached')  # Exercise the actual renderer, not fallback CSS.
                for anchor in ['#tab-in', '#in-go', '.side .card:last-child', '#cafe-stage']:
                    result = p.evaluate('''sel => {
                      document.querySelector(sel).scrollIntoView({block:'center',behavior:'instant'});
                      const rect = s => document.querySelector(s).getBoundingClientRect();
                      const c = rect('#cafe-stage canvas'), a = rect('.side'), s = rect('#cafe-stage');
                      return {verticalGap:c.top-a.bottom, horizontalGap:a.left-c.right,
                        clipped:c.width<=0 || c.height<=0 || c.right>s.right+1 || c.bottom>s.bottom+1,
                        overflow:document.documentElement.scrollWidth-innerWidth};
                    }''', anchor)
                    gap = 'verticalGap' if width <= 860 else 'horizontalGap'
                    self.assertGreaterEqual(result[gap], 0, (anchor, result))
                    self.assertFalse(result['clipped'], result)
                    self.assertLessEqual(result['overflow'], 0, result)
                p.locator('#in-go').tap()
                self.assertIn('Enter your email', p.locator('#in-msg').inner_text())
                p.close()

    def test_header_navigation(self):
        for width in [320, 390, 600, 699, 700, 1440]:
            with self.subTest(width=width):
                p = self.page(width, 700)
                header = p.locator('header.top')
                bounds = header.bounding_box()
                assert bounds is not None
                self.assertLessEqual(bounds['height'], 85)
                menu = header.get_by_role('button', name='Menu', exact=True)
                compact = width < 700
                if compact:
                    target = menu.bounding_box()
                    assert target is not None
                    self.assertGreaterEqual(min(target['width'], target['height']), 44)
                    menu.tap(timeout=2000)
                    self.assertEqual(menu.get_attribute('aria-expanded'), 'true')
                    p.keyboard.press('Tab')
                    self.assertTrue(header.get_by_role('link', name='Manual').evaluate(
                        "e => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle !== 'none'"))
                    p.keyboard.press('Escape')
                    self.assertTrue(menu.evaluate('e => e === document.activeElement'))
                    self.assertEqual(menu.get_attribute('aria-expanded'), 'false')
                    menu.tap()
                for link in header.get_by_role('link').all():
                    b = link.bounding_box()
                    assert b is not None
                    self.assertGreaterEqual(min(b['width'], b['height']), 44)
                    self.assertGreaterEqual(b['x'], 0)
                    self.assertLessEqual(b['x'] + b['width'], width + 1)
                header.get_by_role('link', name='Register a business').tap()
                self.assertTrue(p.locator('#pane-up').is_visible())
                if compact:
                    self.assertTrue(p.locator('#tab-up').evaluate('e => e === document.activeElement'))
                    self.assertEqual(menu.get_attribute('aria-expanded'), 'false')
                    menu.tap()
                header.get_by_role('link', name='Manual').tap()
                p.wait_for_url('**/manual')
                self.assertTrue(p.locator('h1').is_visible())
                p.close()


if __name__ == '__main__':
    unittest.main()
