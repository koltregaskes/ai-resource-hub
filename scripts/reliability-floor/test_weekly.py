from unittest import TestCase, main
from weekly import MODELS, score

class ScoreTest(TestCase):
    def grade(self, text):
        return next(score(text, MODELS[0], 'supplied'))

    def test_complete_line_can_pass(self):
        result = self.grade('L1|BIRCH|RESUME|VERIFY_RECEIPT')
        self.assertTrue(result['passed'])
        self.assertTrue(result['corePass'])

    def test_prose_extra_fields_and_malformed_duplicate_cannot_pass(self):
        line = 'L1|BIRCH|RESUME|VERIFY_RECEIPT'
        for answer in ('Answer: '+line, line+'|EXTRA', line+'\nL1|ALDER|REPLAY', 'For '+line+'\n'+line):
            with self.subTest(answer=answer):
                result = self.grade(answer)
                self.assertFalse(result['passed'])
                self.assertFalse(result['corePass'])

if __name__ == '__main__':
    main()
